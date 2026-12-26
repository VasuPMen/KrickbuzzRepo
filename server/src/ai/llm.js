/**
 * Any OpenAI-compatible chat endpoint. Keys come from the environment; with none set,
 * `available` is false and every feature uses its built-in fallback.
 *
 * Free tiers are small (Groq: about 100 requests a day per model), and commentary alone could
 * empty one in minutes. So there are two queues for the same models: a waiting fan (questions,
 * moderation) gets the fastest provider first, and background work (commentary, summaries)
 * starts from the other end and leaves the fast one alone if there is any alternative.
 * Commentary on a match an operator is scoring sits between the two: fans are watching for it, so
 * it may use every fast model except the first, which stays free for fans' own requests.
 * An innings summary is background work too, but an operator's match has only two: those may use any model.
 */
/** Models that would spend their time and output tokens on thinking, and how each is told not to. */
function withoutThinking(model) {
  if (/qwen/.test(model)) return { reasoning_effort: 'none' };
  if (/nemotron/.test(model)) return { chat_template_kwargs: { enable_thinking: false } };
  return {};
}

export function providersFromEnv(env = process.env) {
  // A *_MODEL setting may list several models, separated by commas: each has its own limits.
  const entries = (name, key, url, models, extra = {}) => (key
    ? models.split(',').map((m) => m.trim()).filter(Boolean).map((model) => ({
      name, url, key, model, extra: { ...extra, ...withoutThinking(model) },
    }))
    : []);
  return [
    ...entries('groq', env.GROQ_API_KEY, 'https://api.groq.com/openai/v1',
      env.GROQ_MODEL || 'openai/gpt-oss-20b,openai/gpt-oss-120b,qwen/qwen3.8-27b', { reasoning_effort: 'low' }),
    ...entries('gemini', env.GEMINI_API_KEY, 'https://generativelanguage.googleapis.com/v1beta/openai',
      env.GEMINI_MODEL || 'gemini-3.5-flash-lite,gemini-3.1-flash-lite', { reasoning_effort: 'low' }),
    ...entries('openrouter', env.OPENROUTER_API_KEY, 'https://openrouter.ai/api/v1',
      env.OPENROUTER_MODEL || 'openai/gpt-oss-20b'),
    // Anything else that speaks the same protocol: NVIDIA, Ollama, LM Studio, vLLM, a gateway...
    ...entries('custom', env.LLM_BASE_URL && (env.LLM_API_KEY || 'none'), (env.LLM_BASE_URL || '').replace(/\/$/, ''),
      env.LLM_MODEL || 'default'),
  ];
}

export class Llm {
  constructor({ providers = providersFromEnv(), fetchImpl = fetch } = {}) {
    this.providers = providers.map((p) => ({ ...p, coolUntil: 0, plain: false }));
    this.fetch = fetchImpl;
  }

  get available() {
    return this.providers.length > 0;
  }

  /** The order to try models in: for a waiting fan, for live commentary, or for background work. */
  order({ background = false, live = false, anyModel = false } = {}) {
    const ready = (p) => p.coolUntil <= Date.now();
    if (live) return (this.providers.length > 1 ? this.providers.slice(1) : this.providers).filter(ready);
    if (!background) {
      // A model that is resting briefly goes last: a late answer beats none. One that has used up its
      // day will only refuse, and asking it would keep the fan waiting for nothing.
      const soon = (p) => !ready(p) && p.coolUntil <= Date.now() + 60_000;
      return [...this.providers.filter(ready), ...this.providers.filter(soon)];
    }
    const fastest = this.providers[0]?.name;
    const others = this.providers.filter((p) => p.name !== fastest);
    if (anyModel) return [...others, ...this.providers.filter((p) => p.name === fastest).reverse()].filter(ready);
    return (others.length ? others : this.providers).filter(ready);
  }

  /**
   * Ask for a JSON object. Resolves to it, or to null if no model gave a usable one in time.
   * `attemptMs` limits each model, so one that hangs leaves time for the next. `thinkTokens` is room
   * on top of the answer for models that think first; asking for it counts against their limits.
   */
  async json({ system, user, maxTokens = 800, timeoutMs = 6000, attemptMs = timeoutMs, thinkTokens = 0, background = false, live = false, anyModel = false }) {
    const deadline = Date.now() + timeoutMs;
    for (const provider of this.order({ background, live, anyModel })) {
      const left = deadline - Date.now();
      if (left < 200) break;
      try {
        return parseJson(await this.call(provider, { system, user, maxTokens, thinkTokens, timeoutMs: Math.min(left, attemptMs) }));
      } catch (err) {
        this.warn(provider, err);
      }
    }
    return null;
  }

  async call(provider, { system, user, maxTokens, thinkTokens = 0, timeoutMs }) {
    const deadline = Date.now() + timeoutMs;
    const send = () => this.fetch(`${provider.url}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${provider.key}` },
      body: JSON.stringify({
        model: provider.model,
        temperature: 0.4,
        max_tokens: maxTokens + (provider.extra?.reasoning_effort === 'none' && !provider.plain ? 0 : thinkTokens),
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        ...(provider.plain ? {} : { response_format: { type: 'json_object' }, ...provider.extra }),
      }),
      signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
    });
    let res = await send();
    if (res.status === 400 && !provider.plain) {
      const why = await res.text();
      if (why.includes('json_validate_failed')) throw new Error(`HTTP 400: ${why.slice(0, 200)}`); // one bad answer, not a missing feature
      // This model may not support JSON mode or reasoning_effort: retry without them.
      provider.plain = true;
      res = await send();
      if (!res.ok) provider.plain = false;
    }
    if (!res.ok) {
      if (res.status === 429 || res.status >= 500) {
        const wait = Number(res.headers.get('retry-after')) || 30;
        provider.coolUntil = Date.now() + Math.min(wait, 3600) * 1000;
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
