/**
 * Unit tests for parseDate() — the flexible date parser in sc-date.ts (copied from core's src/tools/schedule.ts; ported from tests/unit/tools/schedule.test.ts).
 *
 * Covers: ISO passthrough, English month names, Thai abbreviations,
 * relative dates (today/tomorrow), slash format, and fallback behaviour.
 */

import { describe, it, expect } from 'bun:test';
import { parseDate } from '../sc-date.ts';

/** Helper: format a Date as YYYY-MM-DD in local timezone (mirrors fmtLocal). */
function fmtLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const THIS_YEAR = new Date().getFullYear();

// ============================================================================
// ISO format passthrough
// ============================================================================

describe('parseDate — ISO format passthrough', () => {
  it('should return YYYY-MM-DD as-is', () => {
    expect(parseDate('2026-03-05')).toBe('2026-03-05');
  });

  it('should return other valid ISO dates unchanged', () => {
    expect(parseDate('2025-12-31')).toBe('2025-12-31');
    expect(parseDate('2026-01-01')).toBe('2026-01-01');
  });
});

// ============================================================================
// English month names
// ============================================================================

describe('parseDate — English month names', () => {
  it('should parse "5 Mar" (day first, abbreviated)', () => {
    expect(parseDate('5 Mar')).toBe(`${THIS_YEAR}-03-05`);
  });

  it('should parse "March 5" (month first, full name)', () => {
    expect(parseDate('March 5')).toBe(`${THIS_YEAR}-03-05`);
  });

  it('should parse "5 March 2026" (day month year)', () => {
    expect(parseDate('5 March 2026')).toBe('2026-03-05');
  });

  it('should parse "Dec 25" (month first, abbreviated)', () => {
    expect(parseDate('Dec 25')).toBe(`${THIS_YEAR}-12-25`);
  });

  it('should parse "January 1, 2027" (month first with comma and year)', () => {
    expect(parseDate('January 1, 2027')).toBe('2027-01-01');
  });
});

// ============================================================================
// Thai month abbreviations
// ============================================================================

describe('parseDate — Thai month abbreviations', () => {
  it('should parse "5 มี.ค." (formal Thai abbreviation with dots)', () => {
    expect(parseDate('5 มี.ค.')).toBe(`${THIS_YEAR}-03-05`);
  });

  it('should parse "5 มีค" (informal Thai abbreviation without dots)', () => {
    expect(parseDate('5 มีค')).toBe(`${THIS_YEAR}-03-05`);
  });

  it('should parse "15 ก.พ." (February, formal)', () => {
    expect(parseDate('15 ก.พ.')).toBe(`${THIS_YEAR}-02-15`);
  });

  it('should parse "28 ธ.ค." (December, formal)', () => {
    expect(parseDate('28 ธ.ค.')).toBe(`${THIS_YEAR}-12-28`);
  });
});

// ============================================================================
// Relative dates
// ============================================================================

describe('parseDate — relative dates', () => {
  it('should parse "today" to current date', () => {
    const expected = fmtLocal(new Date());
    expect(parseDate('today')).toBe(expected);
  });

  it('should parse "Today" (case-insensitive)', () => {
    const expected = fmtLocal(new Date());
    expect(parseDate('Today')).toBe(expected);
  });

  it('should parse "tomorrow" to the next day', () => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    const expected = fmtLocal(d);
    expect(parseDate('tomorrow')).toBe(expected);
  });

  it('should parse "TOMORROW" (case-insensitive)', () => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    const expected = fmtLocal(d);
    expect(parseDate('TOMORROW')).toBe(expected);
  });
});

// ============================================================================
// Slash format (DD/MM and DD/MM/YYYY)
// ============================================================================

describe('parseDate — slash format', () => {
  it('should parse "5/3" as day 5, month 3', () => {
    expect(parseDate('5/3')).toBe(`${THIS_YEAR}-03-05`);
  });

  it('should parse "5/3/2026" as day 5, month 3, year 2026', () => {
    expect(parseDate('5/3/2026')).toBe('2026-03-05');
  });

  it('should parse "25/12" as day 25, month 12', () => {
    expect(parseDate('25/12')).toBe(`${THIS_YEAR}-12-25`);
  });

  it('should parse "1/1/27" as two-digit year (2027)', () => {
    expect(parseDate('1/1/27')).toBe('2027-01-01');
  });

  it('should parse dash-separated "5-3" same as slash', () => {
    expect(parseDate('5-3')).toBe(`${THIS_YEAR}-03-05`);
  });
});

// ============================================================================
// Invalid/unrecognized input — fallback to today
// ============================================================================

describe('parseDate — fallback behaviour', () => {
  it('should fall back to today for unrecognized text', () => {
    const expected = fmtLocal(new Date());
    expect(parseDate('some random text')).toBe(expected);
  });

  it('should fall back to today for empty-ish input', () => {
    const expected = fmtLocal(new Date());
    expect(parseDate('   ')).toBe(expected);
  });

  it('should fall back to today for gibberish', () => {
    const expected = fmtLocal(new Date());
    expect(parseDate('xyz123')).toBe(expected);
  });
});

// ============================================================================
// The copy is core's function: same answer on a table of inputs (needs arra's checkout)
// ============================================================================

import { setSystemTime } from 'bun:test';
import { hasCore, CORE, tmpDir } from './helpers.ts';
import { join } from 'node:path';

describe.skipIf(!hasCore)('parseDate — the same as core\'s', () => {
  const INPUTS = ['2026-03-05', ' 2026-03-05 ', '5 Mar', '5 March', '5 mar 2026', 'Mar 5', 'March 5, 2026', 'march 5 2026', 'MAR 5', '31 Dec', '32 Dec', '0 Jan', '5 Foo',
    '5 ก.พ.', '28 ก.พ. 2027', 'มีค. 3', '12 ธ.ค.', '5 พย', '1 ม.ค.', 'today', 'TODAY', 'tomorrow', ' Tomorrow ', '5/3', '5/3/26', '05-03-2026', '31/12', '1/13', '0/5', '5/0', '2026-3-5',
    '20260305', '', '   ', 'whenever', 'next friday', '5', '5 Mar 26', '١٢ مارس'];
  it('every input, at three different clocks (a plain day, the new year, a month end)', async () => {
    process.env.ORACLE_DATA_DIR = tmpDir('arra-schedule-date-');   // core's config.ts makes its data folder on import
    const core = await import(join(CORE, 'src/tools/schedule.ts'));
    for (const at of ['2027-03-01T08:00:00.000Z', '2026-12-31T20:30:00.000Z', '2028-02-29T23:59:00.000Z']) {
      setSystemTime(new Date(at));
      try { for (const input of INPUTS) expect([at, input, parseDate(input)]).toEqual([at, input, core.parseDate(input)]); } finally { setSystemTime(); }
    }
  });
});
