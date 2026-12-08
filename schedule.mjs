// The Schedule page: the events of the next 60 days grouped by day, a form to add one, buttons to finish or cancel one.
// It only talks to this plugin's own routes through the host (host.fetchJson): GET /api/schedule, POST /api/schedule, PATCH /api/schedule/:id.
import { STATUSES, actionsFor, addBody, groupDays, listPath, summary } from './sc-model.mjs';

const CSS = `.sc{padding:16px;max-width:820px;margin:0 auto;font:14px/1.45 system-ui,sans-serif}.sc h3{margin:18px 0 6px;font-size:13px;opacity:.7;text-transform:uppercase}
.sc .row{display:flex;gap:10px;align-items:baseline;padding:6px 0;border-bottom:1px solid rgba(127,127,127,.25)}.sc .t{width:56px;opacity:.7;flex:none}.sc .e{flex:1}
.sc .n{opacity:.6;font-size:12px}.sc form{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 12px}.sc input,.sc select,.sc button{font:inherit;padding:4px 8px;border:1px solid rgba(127,127,127,.5);border-radius:6px;background:transparent;color:inherit}
.sc .err{color:#c0392b;margin:8px 0}.sc .empty{opacity:.6;padding:18px 0}`;

function el(tag, props = {}, ...kids) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids);
  return node;
}

export default {
  name: 'schedule',
  // Studio calls mount(el, ctx) (arra frontend/src/plugins/PluginBundle.tsx); ctx.el is the same box (arra-oracle-v3#3166)
  mount(box, ctx) {
    const host = ctx.host;
    let status = 'pending', disposed = false;
    const root = el('div', { className: 'sc' });
    const style = el('style', { textContent: CSS });
    const msg = el('div', { className: 'err' });
    const list = el('div');
    box.append(style, root);

    const field = (name, placeholder, type = 'text') => el('input', { name, placeholder, type, required: name === 'date' || name === 'event' });
    const form = el('form', {}, field('date', 'date (5 Mar, 2027-03-05, tomorrow)'), field('time', 'time'), field('event', 'event'), field('notes', 'notes'), el('button', { type: 'submit', textContent: 'Add' }));
    const filter = el('select', {}, ...STATUSES.map((s) => el('option', { value: s, textContent: s })));
    root.append(form, filter, msg, list);

    async function load() {
      msg.textContent = '';
      try {
        const out = await host.fetchJson(listPath({ status }));
        if (disposed) return;
        host.title({ title: 'Schedule', meta: summary(out.total, status) });
        list.replaceChildren(...(out.total === 0 ? [el('div', { className: 'empty', textContent: 'No events in the next 60 days.' })] : groupDays(out.events).flatMap((day) => [
          el('h3', { textContent: day.label === day.date ? day.date : `${day.label} · ${day.date}` }),
          ...day.events.map((ev) => el('div', { className: 'row' },
            el('span', { className: 't', textContent: ev.time }), el('span', { className: 'e', textContent: ev.event }), el('span', { className: 'n', textContent: ev.notes ?? '' }),
            ...actionsFor(ev.status).map(([to, label]) => el('button', { textContent: label, onclick: () => change(ev.id, to) })))),
        ])));
      } catch (error) { msg.textContent = `Could not load the schedule: ${error?.message ?? error}`; }
    }
    async function send(path, method, body) {
      try { await host.fetchJson(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return true; }
      catch (error) { msg.textContent = `The server refused it: ${error?.message ?? error}`; return false; }
    }
    const change = async (id, to) => { if (await send(`/api/schedule/${id}`, 'PATCH', { status: to })) load(); };

    form.onsubmit = async (event) => {
      event.preventDefault();
      const body = addBody(Object.fromEntries(new FormData(form)));
      if (body && await send('/api/schedule', 'POST', body)) { form.reset(); load(); }
    };
    filter.onchange = () => { status = filter.value; load(); };
    load();
    return { dispose() { disposed = true; style.remove(); root.remove(); } };
  },
};
