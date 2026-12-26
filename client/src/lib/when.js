const day = { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' };
const withYear = { ...day, year: 'numeric' };

/** "Sun, 27 Dec, 7:30 pm", in the time zone of whoever is looking. */
export function startTime(iso, now = new Date()) {
  const at = new Date(iso);
  return new Intl.DateTimeFormat('en-IN', at.getFullYear() === now.getFullYear() ? day : withYear).format(at);
}

/** What a datetime-local input holds: local time, without a zone. */
export function toInput(iso) {
  if (!iso) return '';
  const at = new Date(iso);
  return new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export const fromInput = (value) => (value ? new Date(value).toISOString() : null);
