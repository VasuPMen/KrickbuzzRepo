/**
 * Any OpenAI-compatible chat endpoint, tried in order. Keys come from the environment;
 * with none set, `available` is false and every feature uses its built-in fallback.
 */
const env = process.env;

function providersFromEnv() {
  return [
    env.GROQ_API_KEY && {
      name: 'groq', url: 'https://api.groq.com/openai/v1', key: env.GROQ_API_KEY,
      model: env.GROQ_MODEL || 'openai/gpt-oss-20b', extra: { reasoning_effort: 'low' },
    },
    env.GEMINI_API_KEY && {
      name: 'gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai', key: env.GEMINI_API_KEY,
      model: env.GEMINI_MODEL || 'gemini-3.5-flash-lite', extra: { reasoning_effort: 'low' },
    },
    env.OPENROUTER_API_KEY && {
      name: 'openrouter', url: 'https://openrouter.ai/api/v1', key: env.OPENROUTER_API_KEY,
      model: env.OPENROUTER_MODEL || 'openai/gpt-oss-20b', extra: {},
    },
    // Anything else that speaks the same protocol: Ollama, LM Studio, vLLM, a gateway...
    env.LLM_BASE_URL && {
      name: 'custom', url: env.LLM_BASE_URL.replace(/\/$/, ''), key: env.LLM_API_KEY || 'none',
      model: env.LLM_MODEL || 'default', extra: {},
    },
  ].filter(Boolean);
}

export class Llm {
  constructor({ providers = providersFromEnv(), fetchImpl = fetch } = {}) {
    this.providers = providers.map((p) => ({ ...p, coolUntil: 0, plain: false }));
    this.fetch = fetchImpl;
  }

  get available() {
    return this.providers.length > 0;
  }

  /**
   * Ask for a JSON object. Resolves to it, or to null if no provider gave a usable one in time.
   * `background` calls (commentary) respect a provider's rate-limit cool-down; a waiting fan's
   * question or chat message still gets a try.
   */
  async json({ system, user, maxTokens = 800, timeoutMs = 6000, background = false }) {
    const deadline = Date.now() + timeoutMs;
    for (const provider of this.providers) {
      if (background && provider.coolUntil > Date.now()) continue;
      const left = deadline - Date.now();
      if (left < 200) break;
      try {
        return parseJson(await this.call(provider, { system, user, maxTokens, timeoutMs: left }));
      } catch (err) {
        this.warn(provider, err);
      }
    }
    return null;
  }

  async call(provider, { system, user, maxTokens, timeoutMs }) {
    const deadline = Date.now() + timeoutMs;
    const send = () => this.fetch(`${provider.url}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${provider.key}` },
      body: JSON.stringify({
        model: provider.model,
        temperature: 0.4,
        max_tokens: maxTokens,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        ...(provider.plain ? {} : { response_format: { type: 'json_object' }, ...provider.extra }),
      }),
      signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
    });
    let res = await send();
    if (res.status === 400 && !provider.plain) {
      // This model may not support JSON mode or reasoning_effort: retry without them.
      provider.plain = true;
      res = await send();
      if (!res.ok) provider.plain = false;
    }
    if (!res.ok) {
      if (res.status === 429 || res.status >= 500) {
        const wait = Number(res.headers.get('retry-after')) || 30;
        provider.coolUntil = Date.now() + Math.min(wait, 600) * 1000;
      }
      throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    }
    const body = await res.json();
    const content = body.choices?.[0]?.message?.content;
    if (!content) throw new Error('empty completion');
    return content;
  }

  warn(provider, err) {
    if (Date.now() - (provider.warnedAt || 0) < 30_000) return;
    provider.warnedAt = Date.now();
    console.warn(`[ai] ${provider.name} (${provider.model}): ${err.message}`);
  }
}

export function parseJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('no JSON in completion');
  return JSON.parse(text.slice(start, end + 1));
}
