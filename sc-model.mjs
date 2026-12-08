// sc-model.mjs: the page's logic with no DOM, so it can be tested. Used by schedule.mjs (named in plugin.json "ui").
export const STATUSES = ['pending', 'done', 'cancelled', 'all'];

/** YYYY-MM-DD of a Date in the browser's own zone (what a person means by "today"). */
export function localDay(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The list URL: events from today for `days` days, in the given status. The API caps `limit` at 200. */
export function listPath({ status = 'pending', days = 60 } = {}, now = new Date()) {
  const to = new Date(now);
  to.setDate(to.getDate() + days);
  const q = new URLSearchParams({ status: STATUSES.includes(status) ? status : 'pending', from: localDay(now), to: localDay(to), limit: '200' });
  return `/api/schedule?${q}`;
}

/** The events of a list answer grouped by day, in the order the API gave them: [{ date, label, events }]. */
export function groupDays(events, now = new Date()) {
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const names = { [localDay(now)]: 'today', [localDay(tomorrow)]: 'tomorrow' };
  const days = [];
  for (const ev of events ?? []) {
    let day = days.find((d) => d.date === ev.date);
    if (!day) days.push(day = { date: ev.date, label: names[ev.date] ?? ev.date, events: [] });
    day.events.push(ev);
  }
  return days;
}

/** The POST body of the add form: blanks dropped, text trimmed; null when the date or the event is missing. */
export function addBody(form) {
  const field = (k) => String(form?.[k] ?? '').trim();
  if (!field('date') || !field('event')) return null;
  const body = { date: field('date'), event: field('event') };
  for (const k of ['time', 'notes']) if (field(k)) body[k] = field(k);
  return body;
}

/** The buttons an event shows: a pending one can be finished or cancelled, any other can be put back. */
export function actionsFor(status) {
  return status === 'pending' || !status ? [['done', 'Done'], ['cancelled', 'Cancel']] : [['pending', 'Reopen']];
}

export const summary = (n, status) => (n === 0 ? `nothing ${status === 'all' ? 'scheduled' : status}` : `${n} ${status === 'all' ? 'events' : status}`);
