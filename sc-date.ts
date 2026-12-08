// Date parsing of the schedule. Copied verbatim from arra-oracle-v3 src/tools/schedule.ts (parseDate, MONTHS, fmtLocal) at
// 9f19e0d1; tests/parse-date.test.ts compares it with core's own function on a table of inputs.

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3,
  apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
  // Thai abbreviated months (formal: ม.ค., common: มค.)
  'ม.ค.': 1, 'มค.': 1, 'มค': 1,
  'ก.พ.': 2, 'กพ.': 2, 'กพ': 2,
  'มี.ค.': 3, 'มีค.': 3, 'มีค': 3,
  'เม.ย.': 4, 'เมย.': 4, 'เมย': 4,
  'พ.ค.': 5, 'พค.': 5, 'พค': 5,
  'มิ.ย.': 6, 'มิย.': 6, 'มิย': 6,
  'ก.ค.': 7, 'กค.': 7, 'กค': 7,
  'ส.ค.': 8, 'สค.': 8, 'สค': 8,
  'ก.ย.': 9, 'กย.': 9, 'กย': 9,
  'ต.ค.': 10, 'ตค.': 10, 'ตค': 10,
  'พ.ย.': 11, 'พย.': 11, 'พย': 11,
  'ธ.ค.': 12, 'ธค.': 12, 'ธค': 12,
};

/**
 * Parse flexible date input to YYYY-MM-DD.
 * Handles: "5 Mar", "2026-03-05", "March 5", "5/3", "tomorrow", "today"
 */
export function parseDate(input: string): string {
  const trimmed = input.trim();

  // Already YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;

  const now = new Date();
  const thisYear = now.getFullYear();

  // Relative: today/tomorrow
  if (/^today$/i.test(trimmed)) return fmtLocal(now);
  if (/^tomorrow$/i.test(trimmed)) {
    now.setDate(now.getDate() + 1);
    return fmtLocal(now);
  }

  // "5 Mar", "5 March", "5 Mar 2026", "Mar 5", "March 5 2026"
  const monthNameMatch = trimmed.match(/^(\d{1,2})\s+([A-Za-zก-๙.]+)(?:\s+(\d{4}))?$/i)
    || trimmed.match(/^([A-Za-zก-๙.]+)\s+(\d{1,2})(?:[,\s]+(\d{4}))?$/i);
  if (monthNameMatch) {
    let day: number, monthStr: string, yearStr: string | undefined;
    if (/^\d/.test(monthNameMatch[1])) {
      day = parseInt(monthNameMatch[1]);
      monthStr = monthNameMatch[2];
      yearStr = monthNameMatch[3];
    } else {
      monthStr = monthNameMatch[1];
      day = parseInt(monthNameMatch[2]);
      yearStr = monthNameMatch[3];
    }
    const month = MONTHS[monthStr.toLowerCase()] || MONTHS[monthStr];
    if (month && day >= 1 && day <= 31) {
      const year = yearStr ? parseInt(yearStr) : thisYear;
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // DD/MM or DD/MM/YYYY
  const slashMatch = trimmed.match(/^(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?$/);
  if (slashMatch) {
    const day = parseInt(slashMatch[1]);
    const month = parseInt(slashMatch[2]);
    const year = slashMatch[3]
      ? (slashMatch[3].length === 2 ? 2000 + parseInt(slashMatch[3]) : parseInt(slashMatch[3]))
      : thisYear;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // Fallback: store with today's date
  return fmtLocal(now);
}

/** UTC calendar day, as the list route's default window and the markdown export write it. */
export function fmt(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Format date in local timezone (avoids UTC shift issues) */
function fmtLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
