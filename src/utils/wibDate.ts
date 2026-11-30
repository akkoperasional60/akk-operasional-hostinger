const WIB_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});

/**
 * Formats any Date or date/timestamp string into pure WIB calendar date `YYYY-MM-DD`
 * without UTC shifting.
 */
export function formatWibDateIso(value?: string | Date | null): string {
  if (!value) {
    return WIB_DATE_FORMATTER.format(new Date());
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : WIB_DATE_FORMATTER.format(value);
  }
  const raw = String(value).trim();
  if (!raw) return '';
  // Pure calendar date YYYY-MM-DD (already date-only, do not parse via UTC midnight)
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return raw;
  }
  // Explicit +07:00 / +0700 WIB timestamp or naive local datetime without Z/offset
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\+07:?00)?$/i.test(raw)) {
    return raw.slice(0, 10);
  }
  // ISO UTC ('Z') or other offset timestamp -> convert explicitly to Asia/Jakarta calendar date
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    return WIB_DATE_FORMATTER.format(parsed);
  }
  const match = raw.match(/^\d{4}-\d{2}-\d{2}/);
  return match ? match[0] : '';
}

/**
 * Adds `days` calendar days to a `YYYY-MM-DD` WIB date using noon UTC (19:00 WIB)
 * so daylight/timezone boundaries never shift the calendar date.
 */
export function addDaysWib(dateIso: string, days: number): string {
  const cleanIso = formatWibDateIso(dateIso);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanIso)) return cleanIso;
  const [year, month, day] = cleanIso.split('-').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + days, 12, 0, 0));
  return Number.isNaN(shifted.getTime()) ? cleanIso : WIB_DATE_FORMATTER.format(shifted);
}

/**
 * Returns today's and tomorrow's pure `YYYY-MM-DD` calendar dates in `Asia/Jakarta` (WIB).
 */
export function getTodayAndTomorrowWib(): { todayWib: string; tomorrowWib: string } {
  const todayWib = WIB_DATE_FORMATTER.format(new Date());
  const tomorrowWib = addDaysWib(todayWib, 1);
  return { todayWib, tomorrowWib };
}
