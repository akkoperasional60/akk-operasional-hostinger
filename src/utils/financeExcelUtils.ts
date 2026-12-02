import * as XLSX from 'xlsx';

export const INDONESIAN_MONTHS = [
  { value: '01', label: 'Januari' },
  { value: '02', label: 'Februari' },
  { value: '03', label: 'Maret' },
  { value: '04', label: 'April' },
  { value: '05', label: 'Mei' },
  { value: '06', label: 'Juni' },
  { value: '07', label: 'Juli' },
  { value: '08', label: 'Agustus' },
  { value: '09', label: 'September' },
  { value: '10', label: 'Oktober' },
  { value: '11', label: 'November' },
  { value: '12', label: 'Desember' }
] as const;

export const getTodayWibIso = (): string => {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  } catch {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
};

export const getTodayWibYearMonth = (): { year: string; month: string; periodMonth: string } => {
  const iso = getTodayWibIso();
  const [year, month] = iso.split('-');
  return {
    year: year || '2026',
    month: month || '12',
    periodMonth: `${year || '2026'}-${month || '12'}`
  };
};

export const formatPeriodMonthLabel = (ym?: string | null): string => {
  const clean = String(ym || '').trim().slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(clean)) return clean || '-';
  const [y, m] = clean.split('-');
  const found = INDONESIAN_MONTHS.find(item => item.value === m);
  return found ? `${found.label} ${y}` : clean;
};

export const buildYearOptions = (existingPeriods: string[] = []): string[] => {
  const currentYear = Number(getTodayWibYearMonth().year) || 2026;
  const years = new Set<string>([
    String(currentYear - 1),
    String(currentYear),
    String(currentYear + 1)
  ]);
  for (const pm of existingPeriods) {
    const y = String(pm || '').slice(0, 4);
    if (/^\d{4}$/.test(y)) years.add(y);
  }
  return Array.from(years).sort((a, b) => Number(a) - Number(b));
};

export const formatIdrCurrency = (val: number): string => {
  const num = Number(val || 0);
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  }).format(Number.isFinite(num) ? num : 0);
};

export const formatDecimalId = (val: number, decimals = 2): string => {
  const num = Number(val || 0);
  return new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  }).format(Number.isFinite(num) ? num : 0);
};

export const formatShortWibDate = (iso?: string | null): string => {
  if (!iso) return '-';
  const clean = String(iso).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean || '-';
  const [y, m, d] = clean.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return dt.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
};

export const diffDaysIso = (laterIso?: string | null, earlierIso?: string | null): number => {
  if (!laterIso || !earlierIso) return 0;
  const c1 = String(laterIso).trim().slice(0, 10);
  const c2 = String(earlierIso).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(c1) || !/^\d{4}-\d{2}-\d{2}$/.test(c2)) return 0;
  const [y1, m1, d1] = c1.split('-').map(Number);
  const [y2, m2, d2] = c2.split('-').map(Number);
  const utc1 = Date.UTC(y1, m1 - 1, d1);
  const utc2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((utc1 - utc2) / 86400000);
};

const MONTH_MAP: Record<string, string> = {
  jan: '01',
  januari: '01',
  january: '01',
  feb: '02',
  peb: '02',
  februari: '02',
  pebruari: '02',
  february: '02',
  mar: '03',
  mrt: '03',
  maret: '03',
  march: '03',
  apr: '04',
  april: '04',
  mei: '05',
  may: '05',
  jun: '06',
  juni: '06',
  june: '06',
  jul: '07',
  juli: '07',
  july: '07',
  agu: '08',
  agt: '08',
  ags: '08',
  aug: '08',
  agustus: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  okt: '10',
  oct: '10',
  oktober: '10',
  october: '10',
  nop: '11',
  nov: '11',
  nopember: '11',
  november: '11',
  des: '12',
  dec: '12',
  desember: '12',
  december: '12'
};

export const parseExcelDateToIso = (raw: unknown): string | null => {
  if (raw === null || raw === undefined || raw === '') return null;
  if (raw instanceof Date) {
    if (isNaN(raw.getTime())) return null;
    return `${raw.getFullYear()}-${String(raw.getMonth() + 1).padStart(2, '0')}-${String(raw.getDate()).padStart(2, '0')}`;
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    if (raw > 20000 && raw < 80000) {
      const parsed = XLSX.SSF.parse_date_code(raw);
      if (parsed && parsed.y && parsed.m && parsed.d) {
        return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
      }
    }
    return null;
  }

  const str = String(raw).trim();
  if (!str || str === '-' || str.toLowerCase() === 'null') return null;

  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = str.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    const y = isoMatch[1];
    const m = isoMatch[2].padStart(2, '0');
    const d = isoMatch[3].padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  // DD MMM YYYY / DD Nop 2026 / DD-MM-YYYY / DD/MM/YYYY
  const parts = str.replace(/,/g, ' ').split(/[\s\/\-]+/).filter(Boolean);
  if (parts.length >= 3) {
    const p0 = parts[0];
    const p1 = parts[1].toLowerCase().replace(/[^a-z0-9]/g, '');
    const p2 = parts[2].replace(/[^\d]/g, '');
    if (/^\d{1,2}$/.test(p0) && p2.length >= 2) {
      const dayNum = Number(p0);
      const monthStr = MONTH_MAP[p1] || MONTH_MAP[p1.slice(0, 3)] || (/^\d{1,2}$/.test(p1) ? p1.padStart(2, '0') : '');
      if (dayNum >= 1 && dayNum <= 31 && monthStr) {
        const yearStr = p2.length === 2 ? `20${p2}` : p2.slice(0, 4);
        return `${yearStr}-${monthStr}-${String(dayNum).padStart(2, '0')}`;
      }
    }
  }

  return null;
};

export const parseAccountingNumber = (raw: unknown): number => {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : 0;
  }
  const str = String(raw ?? '').trim();
  if (!str || str === '-' || str === '–' || /^rp\.?\s*-$/i.test(str)) return 0;

  const isNegative = /^\(.*\)$/.test(str) || str.startsWith('-');
  let cleaned = str.replace(/Rp\.?/gi, '').replace(/IDR/gi, '').replace(/[()\s]/g, '');
  cleaned = cleaned.replace(/^-/, '');
  if (!cleaned || cleaned === '-') return 0;

  const hasDot = cleaned.includes('.');
  const hasComma = cleaned.includes(',');

  if (hasDot && hasComma) {
    const lastDot = cleaned.lastIndexOf('.');
    const lastComma = cleaned.lastIndexOf(',');
    if (lastComma > lastDot) {
      // Indonesian format: 1.250.000,50
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // US format: 1,250,000.50
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = cleaned.split(',');
    if (parts.length === 2 && parts[1].length <= 2) {
      cleaned = `${parts[0]}.${parts[1]}`;
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (hasDot) {
    const parts = cleaned.split('.');
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) {
      // Thousands dot separators like 1.250.000 or 250.000
      cleaned = cleaned.replace(/\./g, '');
    }
  }

  cleaned = cleaned.replace(/[^\d.]/g, '');
  const n = parseFloat(cleaned);
  if (!Number.isFinite(n)) return 0;
  return isNegative ? -n : n;
};
