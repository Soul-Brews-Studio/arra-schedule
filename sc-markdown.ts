// The markdown views of the schedule. tenantMarkdown is arra-oracle-v3 src/routes/schedule/md.ts; exportMarkdown is
// exportScheduleToMarkdown of src/tools/schedule.ts (the file the tool wrote, and GET /api/schedule/md serves when no tenant is set).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { PluginHost } from './plugin-sdk.d.ts';
import { fmt } from './sc-date.ts';
import { schedulePath } from './sc-host.ts';
import type { Row } from './sc-store.ts';

/** ψ/inbox/schedule.md under arra's data folder (core's SCHEDULE_PATH; the path is sc-host.ts schedulePath). */
export function readScheduleFile(host: PluginHost): string | null {
  const path = schedulePath(host);
  return existsSync(path) ? readFileSync(path, 'utf-8') : null;
}

export function tenantMarkdown(tenantId: string, events: Row[]): string {
  const rows = events.map((ev) => `| ${ev.dateRaw || ev.date} | ${ev.time || 'TBD'} | ${ev.event} | ${ev.notes || ''} |`);
  return ['# Schedule', '', `**Tenant**: ${tenantId}`, '', '| Date | Time | Event | Notes |', '|------|------|-------|-------|', ...rows, ''].join('\n');
}

/** Rewrites schedule.md from the pending events, grouped by month, with a recurring section. */
export function exportMarkdown(host: PluginHost, events: Row[]): void {
  const byMonth: Record<string, Row[]> = {};
  for (const ev of events) (byMonth[ev.date.slice(0, 7)] ??= []).push(ev);

  let md = `# Schedule\n\n**Updated**: ${fmt(new Date())}\n**Source**: oracle.db (auto-generated)\n`;
  for (const [month, monthEvents] of Object.entries(byMonth).sort()) {
    const monthName = new Date(month + '-01').toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    md += `\n## ${monthName}\n\n| Date | Time | Event | Notes |\n|------|------|-------|-------|\n`;
    for (const ev of monthEvents) {
      const recur = ev.recurring ? ` (${ev.recurring})` : '';
      md += `| ${ev.dateRaw || ev.date} | ${ev.time || 'TBD'} | ${ev.event}${recur} | ${ev.notes || ''} |\n`;
    }
  }
  const recurring = events.filter((e) => e.recurring);
  if (recurring.length > 0) {
    md += `\n## Recurring\n\n| Day | Time | Event |\n|-----|------|-------|\n`;
    for (const ev of recurring) md += `| ${ev.recurring} | ${ev.time || 'TBD'} | ${ev.event} |\n`;
  }
  md += `\n---\n\nManaged by Oracle. Add events via \`oracle_schedule_add\` or the web UI.\n`;

  const path = schedulePath(host);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, md, 'utf-8');
}
