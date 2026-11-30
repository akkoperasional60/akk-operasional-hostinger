import React, { useState, useEffect, useMemo, useRef } from 'react';
import * as XLSX from 'xlsx';
import {
  ClipboardCheck,
  Calendar,
  Search,
  Plus,
  CheckCircle2,
  Send,
  MessageSquare,
  Trash2,
  X,
  Users,
  Upload,
  Link2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  ArrowLeft,
  Check,
  AlertCircle,
  AlertTriangle,
  Loader2,
  User,
  DollarSign
} from 'lucide-react';
import { logisticsStore } from '../../services/store';
import { branchStore } from '../../services/branchStore';
import { canAccess, getUserRoleDisplayTitle } from '../../utils/rbac';
import { UserProfile } from '../../types';

async function fetchJsonWithTimeout<T = any>(
  url: string,
  options: RequestInit = {},
  timeoutMs = 8000
): Promise<T> {
  const executeFetch = async (): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const mergedHeaders = logisticsStore.buildSessionAuthHeaders(
        (options.headers as Record<string, string>) || {}
      );
      return await fetch(url, {
        ...options,
        headers: mergedHeaders,
        credentials: 'same-origin',
        signal: controller.signal,
        cache: 'no-store'
      });
    } finally {
      clearTimeout(timer);
    }
  };

  let res = await executeFetch();
  if (res.status === 401 && logisticsStore.isPreviewEnvironment()) {
    const recovered = await logisticsStore.ensurePreviewServerSession(true);
    if (recovered) {
      res = await executeFetch();
    }
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.success === false) {
    throw new Error(data?.message || data?.error || `HTTP ${res.status}`);
  }
  return data as T;
}

function getEligibleMarketingSalesUsers(
  allUsers: UserProfile[],
  _activeBranchId: string
): UserProfile[] {
  return allUsers.filter(u => {
    if (u.status !== 'approved') return false;
    const roleNorm = String(u.role || '').toLowerCase().trim();
    const titleNorm = String(getUserRoleDisplayTitle(u.role) || '').toLowerCase().trim();
    return (
      roleNorm === 'marketing_offline' ||
      roleNorm === 'spv_marketing_offline' ||
      titleNorm === 'marketing offline' ||
      titleNorm === 'spv marketing offline'
    );
  });
}

export type MarketingValidationStatus =
  | 'Menunggu Validasi'
  | 'Tervalidasi Siap Kirim'
  | 'Revisi';

export interface InvoiceLineItem {
  id: string;
  keteranganBarang: string;
  ktsFaktur: number;
  satuan: string;
  hargaSatuan: number;
  persenDiskon: number | string;
  nominalDiskon: number;
  totalHarga: number;
}

export interface MarketingInvoiceValidationItem {
  id: string;
  noInvoice: string;
  invoiceDate: string;
  deliveryTomorrowDate: string; // YYYY-MM-DD
  customerName: string;
  areaName: string;
  paymentCategory: 'COD' | 'TEMPO';
  nominalTagihan: number;
  itemSummary: string;
  masterSalesName: string; // Nama Sales di Faktur / Excel (contoh: "17. ZAINAL LKT BALI")
  salesName: string; // Nama Akun di User Management (contoh: "Zainal Abidinsyah")
  salesUserId?: string;
  salesWhatsapp: string;
  validationStatus: MarketingValidationStatus;
  validatedBy?: string;
  validatedAt?: string;
  marketingNotes: string;
  waNotifiedAt?: string;
  lineItems?: InvoiceLineItem[];
}

export interface SalesNameMappingRecord {
  id: string;
  userId: string;
  userFullName: string;
  userPhone: string;
  masterSalesName1: string;
  masterSalesName2: string;
}

export const SALES_MAPPINGS_UPDATED_EVENT = 'akk-sales-mappings-updated';

export const DEFAULT_SALES_MAPPINGS: SalesNameMappingRecord[] = [
  {
    id: 'MAP-SLS-1',
    userId: 'usr-marketing-offline',
    userFullName: 'Zainal Abidinsyah',
    userPhone: '0813-4455-6677',
    masterSalesName1: '17. ZAINAL LKT BALI',
    masterSalesName2: '18. ZAINAL BANYUWANGI'
  },
  {
    id: 'MAP-SLS-2',
    userId: 'usr-operasional',
    userFullName: 'Bayu Novianto Dimas Permana',
    userPhone: '0812-3456-7801',
    masterSalesName1: '23. DIMAS LKT',
    masterSalesName2: 'DIMAS REGULER'
  },
  {
    id: 'MAP-SLS-3',
    userId: 'usr-marketing-gilang',
    userFullName: 'Gilang Arya Pramuditya',
    userPhone: '0813-5566-7788',
    masterSalesName1: '24. GILANG ARYA PRAMUDITYA',
    masterSalesName2: 'GILANG LKT'
  },
  {
    id: 'MAP-SLS-4',
    userId: 'usr-marketing-wongso',
    userFullName: 'Wongso Arrohman Hidayat',
    userPhone: '0813-6677-8899',
    masterSalesName1: '6. WONGSO ARROHMAN HIDAYAT',
    masterSalesName2: 'WONGSO REGULER'
  }
];

let cachedSalesMappings: SalesNameMappingRecord[] = [...DEFAULT_SALES_MAPPINGS];

export function getCachedSalesNameMappings(): SalesNameMappingRecord[] {
  return cachedSalesMappings;
}

export async function fetchSalesNameMappingsFromMysql(): Promise<SalesNameMappingRecord[]> {
  try {
    const res = await fetch('/api/sales-mappings', { cache: 'no-store' }).then(r => r.json());
    if (res && res.success && Array.isArray(res.salesMappings)) {
      cachedSalesMappings = res.salesMappings;
      window.dispatchEvent(new CustomEvent(SALES_MAPPINGS_UPDATED_EVENT, { detail: cachedSalesMappings }));
      return cachedSalesMappings;
    }
  } catch {
    // ignore fetch error
  }
  return cachedSalesMappings;
}

function stripNumericSalesPrefix(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/^\d+[\s.\-_:]*/, '')
    .trim();
}

function escapeRegexLiteral(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWholeWord(haystackUpper: string, wordUpper: string): boolean {
  if (!haystackUpper || !wordUpper || wordUpper.length < 3) return false;
  const rx = new RegExp(`(?:^|[^A-Z0-9])${escapeRegexLiteral(wordUpper)}(?:$|[^A-Z0-9])`, 'i');
  return rx.test(haystackUpper);
}

export function resolveSalesFromMappings(
  rawSalesInput: string,
  mappings: SalesNameMappingRecord[],
  allUsers: UserProfile[] = [],
  explicitUserId?: string
): {
  userId: string;
  userFullName: string;
  userPhone: string;
  masterSalesName: string;
  pairedMasterNames: string[];
} {
  const rawMaster = String(rawSalesInput || '').trim();
  const normMaster = rawMaster.toUpperCase();
  const strippedMaster = stripNumericSalesPrefix(rawMaster);

  const matchMasterToTarget = (candidateRaw: string): boolean => {
    const c = String(candidateRaw || '').trim().toUpperCase();
    if (!c || !normMaster) return false;
    if (normMaster === c) return true;
    const strippedC = stripNumericSalesPrefix(c);
    if (strippedC && strippedMaster && strippedMaster === strippedC) return true;
    if (c.length >= 4 && normMaster.length >= 4 && (normMaster.includes(c) || c.includes(normMaster))) {
      return true;
    }
    if (strippedC.length >= 4 && strippedMaster.length >= 4 && (strippedMaster.includes(strippedC) || strippedC.includes(strippedMaster))) {
      return true;
    }
    return false;
  };

  // Priority 1: Explicit userId or exact mapping match
  const matchedMapping =
    mappings.find(m => explicitUserId && m.userId === explicitUserId) ||
    mappings.find(m => {
      const m1 = String(m.masterSalesName1 || '').trim().toUpperCase();
      const m2 = String(m.masterSalesName2 || '').trim().toUpperCase();
      return (m1 && normMaster === m1) || (m2 && normMaster === m2);
    }) ||
    mappings.find(m => {
      const m1 = String(m.masterSalesName1 || '').trim().toUpperCase();
      const m2 = String(m.masterSalesName2 || '').trim().toUpperCase();
      const uName = String(m.userFullName || '').trim().toUpperCase();
      return (
        matchMasterToTarget(m1) ||
        matchMasterToTarget(m2) ||
        (uName && normMaster && (normMaster === uName || normMaster.includes(uName) || containsWholeWord(normMaster, uName.split(' ')[0])))
      );
    });

  if (matchedMapping) {
    const liveUser = allUsers.find(u => u.id === matchedMapping.userId);
    const userFullName = liveUser?.fullName || matchedMapping.userFullName;
    const userPhone = liveUser?.phone || matchedMapping.userPhone || '0813-4455-6677';
    const paired = [matchedMapping.masterSalesName1, matchedMapping.masterSalesName2].filter(Boolean);
    return {
      userId: matchedMapping.userId,
      userFullName,
      userPhone,
      masterSalesName: rawMaster || matchedMapping.masterSalesName1,
      pairedMasterNames: paired
    };
  }

  // Prioritize marketing/sales-eligible users before checking general staff
  const prioritizedUsers = [
    ...allUsers.filter(
      u => u.role === 'marketing_offline' || u.role === 'marketing_online' || u.role === 'spv_marketing_offline'
    ),
    ...allUsers.filter(
      u => u.role !== 'marketing_offline' && u.role !== 'marketing_online' && u.role !== 'spv_marketing_offline' && u.role !== 'sales_admin' && u.role !== 'spv_sales_admin' && u.role !== 'super_admin'
    )
  ];

  const directUser =
    (explicitUserId ? allUsers.find(u => u.id === explicitUserId) : undefined) ||
    prioritizedUsers.find(u => {
      const uFull = String(u.fullName || '').trim().toUpperCase();
      if (!uFull || !normMaster) return false;
      return uFull === normMaster || uFull === strippedMaster || normMaster.includes(uFull);
    }) ||
    prioritizedUsers.find(u => {
      const tokens = String(u.fullName || '')
        .trim()
        .toUpperCase()
        .split(/\s+/)
        .filter(t => t.length >= 4);
      return tokens.some(t => containsWholeWord(strippedMaster || normMaster, t));
    });

  if (directUser) {
    return {
      userId: directUser.id,
      userFullName: directUser.fullName,
      userPhone: directUser.phone || '0813-4455-6677',
      masterSalesName: rawMaster || directUser.fullName.toUpperCase(),
      pairedMasterNames: [rawMaster || directUser.fullName.toUpperCase()]
    };
  }

  return {
    userId: explicitUserId || '',
    userFullName: rawMaster || 'Tim Marketing',
    userPhone: '0813-4455-6677',
    masterSalesName: rawMaster || 'SALES MARKETING',
    pairedMasterNames: [rawMaster || 'SALES MARKETING']
  };
}

export function doesInvoiceBelongToUser(
  item: MarketingInvoiceValidationItem,
  targetUser: UserProfile | null | undefined,
  mappings: SalesNameMappingRecord[],
  allUsers: UserProfile[] = []
): boolean {
  if (!targetUser || !targetUser.id) return false;
  const resolved = resolveSalesFromMappings(
    item.masterSalesName || item.salesName,
    mappings,
    allUsers,
    item.salesUserId
  );

  if (item.salesUserId && item.salesUserId === targetUser.id) return true;
  if (resolved.userId && resolved.userId === targetUser.id) return true;

  const targetFullLower = String(targetUser.fullName || '').trim().toLowerCase();
  if (targetFullLower) {
    if (resolved.userFullName.trim().toLowerCase() === targetFullLower) return true;
    if (String(item.salesName || '').trim().toLowerCase() === targetFullLower) return true;
  }

  // Check if any mapping entry belongs to targetUser by ID or exact name
  const userMappings = mappings.filter(
    m =>
      m.userId === targetUser.id ||
      (targetFullLower && String(m.userFullName || '').trim().toLowerCase() === targetFullLower)
  );
  const rawMasterUpper = String(item.masterSalesName || item.salesName || '').trim().toUpperCase();
  const strippedItemMaster = stripNumericSalesPrefix(rawMasterUpper);

  for (const m of userMappings) {
    for (const candidate of [m.masterSalesName1, m.masterSalesName2]) {
      const cUpper = String(candidate || '').trim().toUpperCase();
      if (!cUpper) continue;
      const strippedC = stripNumericSalesPrefix(cUpper);
      if (
        rawMasterUpper === cUpper ||
        (strippedItemMaster && strippedC && strippedItemMaster === strippedC) ||
        (cUpper.length >= 4 && rawMasterUpper.includes(cUpper)) ||
        (strippedC.length >= 4 && strippedItemMaster.includes(strippedC))
      ) {
        return true;
      }
    }
  }

  // If already assigned to a different specific userId, do not guess by partial name
  if (resolved.userId && resolved.userId !== targetUser.id) {
    return false;
  }

  const tokens = String(targetUser.fullName || '')
    .trim()
    .toUpperCase()
    .split(/\s+/)
    .filter(t => t.length >= 4);
  return tokens.some(t => containsWholeWord(strippedItemMaster || rawMasterUpper, t));
}

function getTodayIso(): string {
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
}

function getTomorrowIso(): string {
  const today = getTodayIso();
  const [y, m, d] = today.split('-').map(Number);
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, (d || 1) + 1));
  return dt.toISOString().slice(0, 10);
}

function normalizeValidationStatus(raw?: string): MarketingValidationStatus {
  if (!raw) return 'Menunggu Validasi';
  if (raw === 'Tervalidasi Siap Kirim') return 'Tervalidasi Siap Kirim';
  if (raw === 'Revisi' || raw === 'Revisi / Tunda Kirim' || raw.toLowerCase().includes('revisi')) {
    return 'Revisi';
  }
  return 'Menunggu Validasi';
}

function normalizeIsoDate(raw?: string): string {
  if (!raw) return '';
  const m = String(raw).trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : '';
}

function formatReadableDate(iso: string): string {
  const clean = normalizeIsoDate(iso);
  if (!clean) return '-';
  const parts = clean.split('-').map(Number);
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return clean;
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  return dt.toLocaleDateString('id-ID', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
}

function normalizeWaPhone(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '6281344556677';
  if (digits.startsWith('0')) return '62' + digits.slice(1);
  if (digits.startsWith('8')) return '62' + digits;
  return digits;
}

function formatRupiahNumber(num: number): string {
  if (!num || Number.isNaN(num) || num <= 0) return '';
  return Math.round(num).toLocaleString('id-ID');
}

// ============================================================================
// KOMPONEN CUSTOM DROPDOWN MODERN (PENGGANTI NATIVE <select>)
// ============================================================================
export interface ValidationDropdownOption {
  value: string;
  label: string;
  subLabel?: string;
  badge?: string;
  badgeTone?: 'emerald' | 'amber' | 'rose' | 'indigo' | 'blue' | 'slate';
}

interface ModernValidationDropdownProps {
  value: string;
  onChange: (val: string) => void;
  options: ValidationDropdownOption[];
  icon?: React.ReactNode;
  placeholder?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  align?: 'left' | 'right';
  minWidthClass?: string;
}

export const ModernValidationDropdown: React.FC<ModernValidationDropdownProps> = ({
  value,
  onChange,
  options,
  icon,
  placeholder = 'Pilih...',
  searchable = false,
  searchPlaceholder = 'Cari pilihan...',
  align = 'left',
  minWidthClass = 'min-w-[230px]'
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [isOpen]);

  const selected = useMemo(
    () => options.find(o => o.value === value) || options[0] || { value, label: placeholder },
    [options, value, placeholder]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      o =>
        o.label.toLowerCase().includes(q) ||
        (o.subLabel && o.subLabel.toLowerCase().includes(q)) ||
        (o.badge && o.badge.toLowerCase().includes(q))
    );
  }, [options, query]);

  const getBadgeClass = (tone?: ValidationDropdownOption['badgeTone'], isSelected?: boolean) => {
    if (isSelected) return 'bg-white/20 text-white border-white/30';
    switch (tone) {
      case 'emerald':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200';
      case 'amber':
        return 'bg-amber-50 text-amber-700 border-amber-200';
      case 'rose':
        return 'bg-rose-50 text-rose-700 border-rose-200';
      case 'indigo':
        return 'bg-indigo-50 text-indigo-700 border-indigo-200';
      case 'blue':
        return 'bg-blue-50 text-blue-700 border-blue-200';
      default:
        return 'bg-slate-100 text-slate-600 border-slate-200';
    }
  };

  return (
    <div ref={ref} className="relative w-full sm:w-auto">
      <button
        type="button"
        onClick={() => {
          setIsOpen(prev => !prev);
          setQuery('');
        }}
        className={`w-full px-3 py-2 rounded-lg border text-xs font-semibold flex items-center justify-between gap-2 transition cursor-pointer ${minWidthClass} ${
          isOpen
            ? 'bg-white border-blue-600 text-slate-900'
            : 'bg-white border-slate-200 hover:border-blue-500 text-slate-800'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {icon && (
            <span className="w-5 h-5 rounded-md bg-slate-100 text-blue-600 flex items-center justify-center shrink-0">
              {icon}
            </span>
          )}
          <span className="truncate">{selected.label}</span>
          {selected.badge && (
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-bold border shrink-0 ${getBadgeClass(
                selected.badgeTone,
                false
              )}`}
            >
              {selected.badge}
            </span>
          )}
        </div>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-150 shrink-0 ${
            isOpen ? 'rotate-180 text-blue-600' : ''
          }`}
        />
      </button>

      {isOpen && (
        <div
          className={`absolute ${
            align === 'right' ? 'right-0' : 'left-0'
          } mt-1.5 z-50 w-full min-w-[240px] max-w-[calc(100vw-2rem)] sm:min-w-[270px] bg-white border border-slate-200 rounded-xl p-1.5 space-y-1`}
        >
          {searchable && (
            <div className="relative px-1 pt-0.5">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder={searchPlaceholder}
                className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-medium text-slate-900 focus:outline-none focus:border-blue-600"
              />
            </div>
          )}

          <div className="max-h-64 overflow-y-auto space-y-0.5 pr-0.5">
            {filtered.length === 0 ? (
              <div className="py-4 px-3 text-center text-xs text-slate-400">
                Tidak ada pilihan yang cocok
              </div>
            ) : (
              filtered.map(opt => {
                const isSelected = opt.value === value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      onChange(opt.value);
                      setIsOpen(false);
                    }}
                    className={`w-full text-left px-3 py-2 rounded-lg text-xs transition cursor-pointer flex items-center justify-between gap-2 ${
                      isSelected
                        ? 'bg-blue-600 text-white font-semibold'
                        : 'text-slate-700 hover:bg-slate-50 font-medium'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate">{opt.label}</span>
                        {opt.badge && (
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border shrink-0 ${getBadgeClass(
                              opt.badgeTone,
                              isSelected
                            )}`}
                          >
                            {opt.badge}
                          </span>
                        )}
                      </div>
                      {opt.subLabel && (
                        <span
                          className={`block text-[10px] truncate mt-0.5 ${
                            isSelected ? 'text-blue-100' : 'text-slate-400'
                          }`}
                        >
                          {opt.subLabel}
                        </span>
                      )}
                    </div>
                    {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};

// ============================================================================
// KOMPONEN KALENDER POPOVER MODERN (PENGGANTI NATIVE DATE PICKER)
// ============================================================================
const INDONESIAN_MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember'
];

const SHORT_DAYS = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

interface ModernCalendarPopoverProps {
  value: string; // '' or 'YYYY-MM-DD'
  onChange: (isoDate: string) => void;
  labelPrefix?: string;
  allowEmpty?: boolean;
  emptyLabel?: string;
}

export const ModernCalendarPopover: React.FC<ModernCalendarPopoverProps> = ({
  value,
  onChange,
  labelPrefix = 'Kalender Kirim:',
  allowEmpty = true,
  emptyLabel = 'Semua Tanggal'
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const initialDate = useMemo(() => {
    if (value) {
      const [y, m] = value.split('-').map(Number);
      if (y && m) return { year: y, month: m - 1 };
    }
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  }, [value]);

  const [viewYear, setViewYear] = useState(initialDate.year);
  const [viewMonth, setViewMonth] = useState(initialDate.month);

  useEffect(() => {
    if (value) {
      const [y, m] = value.split('-').map(Number);
      if (y && m) {
        setViewYear(y);
        setViewMonth(m - 1);
      }
    }
  }, [value]);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isOpen]);

  const calendarDays = useMemo(() => {
    const firstDayOfWeek = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells: Array<{ day: number | null; iso: string }> = [];

    for (let i = 0; i < firstDayOfWeek; i++) {
      cells.push({ day: null, iso: '' });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({ day: d, iso });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const handlePrevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear(y => y - 1);
    } else {
      setViewMonth(m => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear(y => y + 1);
    } else {
      setViewMonth(m => m + 1);
    }
  };

  const todayIso = getTodayIso();
  const tomorrowIso = getTomorrowIso();

  return (
    <div ref={ref} className="relative w-full sm:w-auto">
      <button
        type="button"
        onClick={() => setIsOpen(prev => !prev)}
        className={`w-full sm:w-auto px-3 py-2 rounded-lg border text-xs font-semibold flex items-center justify-between gap-2 transition cursor-pointer ${
          isOpen
            ? 'bg-white border-blue-600 text-slate-900'
            : 'bg-slate-50 border-slate-200 hover:border-blue-500 text-slate-800'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-5 h-5 rounded-md bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
            <Calendar className="w-3.5 h-3.5" />
          </span>
          {labelPrefix && (
            <span className="text-[11px] font-medium text-slate-500 shrink-0">
              {labelPrefix}
            </span>
          )}
          <span className="font-mono font-bold text-slate-900 truncate">
            {value ? formatReadableDate(value) : emptyLabel}
          </span>
        </div>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-150 shrink-0 ${
            isOpen ? 'rotate-180 text-blue-600' : ''
          }`}
        />
      </button>

      {isOpen && (
        <div className="absolute left-0 mt-1.5 z-50 w-72 max-w-[calc(100vw-2rem)] bg-white border border-slate-200 rounded-xl p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={handlePrevMonth}
              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="text-xs font-bold text-slate-900">
              {INDONESIAN_MONTHS[viewMonth]} {viewYear}
            </div>
            <button
              type="button"
              onClick={handleNextMonth}
              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center">
            {SHORT_DAYS.map(d => (
              <div key={d} className="text-[10px] font-bold text-slate-400 py-1">
                {d}
              </div>
            ))}
            {calendarDays.map((cell, idx) => {
              if (!cell.day) {
                return <div key={`empty-${idx}`} className="h-7" />;
              }
              const isSelected = cell.iso === value;
              const isToday = cell.iso === todayIso;
              return (
                <button
                  key={cell.iso}
                  type="button"
                  onClick={() => {
                    onChange(cell.iso);
                    setIsOpen(false);
                  }}
                  className={`h-7 rounded-lg text-[11px] font-mono font-bold transition cursor-pointer flex items-center justify-center ${
                    isSelected
                      ? 'bg-blue-600 text-white'
                      : isToday
                      ? 'bg-blue-50 text-blue-600 border border-blue-200'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-1.5 pt-2 border-t border-slate-200">
            {allowEmpty && (
              <button
                type="button"
                onClick={() => {
                  onChange('');
                  setIsOpen(false);
                }}
                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 text-[10px] font-semibold cursor-pointer"
              >
                Semua Tanggal
              </button>
            )}
            <div className="flex items-center gap-1 ml-auto">
              <button
                type="button"
                onClick={() => {
                  onChange(todayIso);
                  setIsOpen(false);
                }}
                className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-600 text-[10px] font-semibold cursor-pointer"
              >
                Hari Ini
              </button>
              <button
                type="button"
                onClick={() => {
                  onChange(tomorrowIso);
                  setIsOpen(false);
                }}
                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-semibold cursor-pointer"
              >
                Besok
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// ============================================================================
// KOMPONEN STATUS VALIDASI DROPDOWN COMPACT PER BARIS FAKTUR
// ============================================================================
const ROW_STATUS_OPTIONS: Array<{
  value: MarketingValidationStatus;
  shortLabel: string;
  fullLabel: string;
  tone: 'emerald' | 'amber' | 'rose';
}> = [
  {
    value: 'Tervalidasi Siap Kirim',
    shortLabel: 'Tervalidasi',
    fullLabel: 'Tervalidasi Siap Kirim',
    tone: 'emerald'
  },
  {
    value: 'Menunggu Validasi',
    shortLabel: 'Menunggu',
    fullLabel: 'Menunggu Validasi',
    tone: 'amber'
  },
  {
    value: 'Revisi',
    shortLabel: 'Revisi',
    fullLabel: 'Revisi',
    tone: 'rose'
  }
];

const RowStatusDropdown: React.FC<{
  value: MarketingValidationStatus;
  onChange: (status: MarketingValidationStatus) => void;
}> = ({ value, onChange }) => {
  const [isOpen, setIsOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isOpen]);

  const normalized = normalizeValidationStatus(value);
  const currentOpt = ROW_STATUS_OPTIONS.find(o => o.value === normalized) || ROW_STATUS_OPTIONS[1];

  const triggerClass =
    currentOpt.tone === 'emerald'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:border-emerald-400'
      : currentOpt.tone === 'rose'
      ? 'bg-rose-50 text-rose-700 border-rose-200 hover:border-rose-400'
      : 'bg-amber-50 text-amber-700 border-amber-200 hover:border-amber-400';

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setIsOpen(prev => !prev)}
        className={`h-8 px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center justify-between gap-1.5 transition cursor-pointer whitespace-nowrap ${triggerClass}`}
        title={currentOpt.fullLabel}
      >
        <span>{currentOpt.shortLabel}</span>
        <ChevronDown className={`w-3 h-3 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {isOpen && (
        <div className="absolute right-0 mt-1 z-50 w-44 bg-white border border-slate-200 rounded-xl p-1.5 space-y-1">
          {ROW_STATUS_OPTIONS.map(opt => {
            const isSelected = opt.value === normalized;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  onChange(opt.value);
                  setIsOpen(false);
                }}
                className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[11px] font-semibold flex items-center justify-between gap-2 transition cursor-pointer ${
                  isSelected
                    ? opt.tone === 'emerald'
                      ? 'bg-emerald-600 text-white'
                      : opt.tone === 'rose'
                      ? 'bg-rose-600 text-white'
                      : 'bg-amber-600 text-white'
                    : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span>{opt.fullLabel}</span>
                {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

// ============================================================================
// SUB-MENU BARU MARKETING OFFLINE: MAPPING NAMA SALES
// Terintegrasi langsung ke Validasi Faktur & Aplikasi Penagihan Pelanggan
// ============================================================================
export const MarketingSalesMappingView: React.FC<{
  onNavigateTab?: (tab: string) => void;
}> = ({ onNavigateTab }) => {
  const [marketingOfflineUsers, setMarketingOfflineUsers] = useState<UserProfile[]>(() =>
    getEligibleMarketingSalesUsers(logisticsStore.getUsers(), branchStore.getSelectedOriginBranchId())
  );
  const [salesMappings, setSalesMappings] = useState<SalesNameMappingRecord[]>([]);
  const [editingMappingId, setEditingMappingId] = useState<string | null>(null);
  const [mapUserId, setMapUserId] = useState<string>('');
  const [mapMasterName1, setMapMasterName1] = useState<string>('');
  const [mapMasterName2, setMapMasterName2] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isLoadingMysql, setIsLoadingMysql] = useState<boolean>(true);
  const [isSavingMysql, setIsSavingMysql] = useState<boolean>(false);
  const [dbErrorMessage, setDbErrorMessage] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  const loadMappingsAndUsersFromMysql = async () => {
    setIsLoadingMysql(true);
    setDbErrorMessage(null);
    try {
      const res = await fetchJsonWithTimeout<{
        success: boolean;
        salesMappings: SalesNameMappingRecord[];
        marketingOfflineUsers?: UserProfile[];
      }>('/api/sales-mappings', { method: 'GET' }, 8000);

      const dbMappings = Array.isArray(res.salesMappings) ? res.salesMappings : [];
      setSalesMappings(dbMappings);
      cachedSalesMappings = dbMappings;
      window.dispatchEvent(new CustomEvent(SALES_MAPPINGS_UPDATED_EVENT, { detail: dbMappings }));

      const storeOffline = getEligibleMarketingSalesUsers(
        logisticsStore.getUsers(),
        branchStore.getSelectedOriginBranchId()
      );
      const apiOffline = Array.isArray(res.marketingOfflineUsers) ? res.marketingOfflineUsers : [];
      const mergedMap = new Map<string, UserProfile>();
      [...apiOffline, ...storeOffline].forEach(u => {
        if (u && u.id) mergedMap.set(u.id, u);
      });
      const finalUsers = Array.from(mergedMap.values());
      setMarketingOfflineUsers(finalUsers);
      if (finalUsers.length > 0) {
        setMapUserId(prev => (prev && finalUsers.some(u => u.id === prev) ? prev : finalUsers[0].id));
      }
    } catch (err: any) {
      setDbErrorMessage(err?.message || 'Gagal memuat data Mapping Nama Sales, silakan coba lagi.');
    } finally {
      setIsLoadingMysql(false);
    }
  };

  useEffect(() => {
    void loadMappingsAndUsersFromMysql();
  }, []);

  const selectedAccount = useMemo(
    () => marketingOfflineUsers.find(u => u.id === mapUserId),
    [marketingOfflineUsers, mapUserId]
  );

  const handleSaveMapping = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetUser = marketingOfflineUsers.find(u => u.id === mapUserId);
    if (!targetUser || !mapMasterName1.trim()) {
      showToast('Pilih Akun Marketing Offline dan isi minimal Master Nama Sales 1.');
      return;
    }

    const prevSnapshot = [...salesMappings];
    const payload = {
      userId: targetUser.id,
      userFullName: targetUser.fullName,
      userPhone: targetUser.phone || '-',
      masterSalesName1: mapMasterName1.trim().toUpperCase(),
      masterSalesName2: mapMasterName2.trim().toUpperCase()
    };

    const optimisticId = editingMappingId || `MAP-TMP-${Date.now()}`;
    const optimisticEntry: SalesNameMappingRecord = { id: optimisticId, ...payload };
    const optimisticList = editingMappingId
      ? salesMappings.map(m => (m.id === editingMappingId ? optimisticEntry : m))
      : [...salesMappings, optimisticEntry];
    setSalesMappings(optimisticList);
    setIsSavingMysql(true);
    setDbErrorMessage(null);

    try {
      if (editingMappingId) {
        await fetchJsonWithTimeout(
          `/api/sales-mappings/${encodeURIComponent(editingMappingId)}`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          },
          8000
        );
        showToast(`Perubahan Mapping Nama Sales untuk ${payload.userFullName} berhasil disimpan.`);
      } else {
        await fetchJsonWithTimeout(
          '/api/sales-mappings',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          },
          8000
        );
        showToast(`Mapping Nama Sales untuk ${payload.userFullName} berhasil disimpan.`);
      }
      setEditingMappingId(null);
      setMapMasterName1('');
      setMapMasterName2('');
      await loadMappingsAndUsersFromMysql();
    } catch (err: any) {
      setSalesMappings(prevSnapshot);
      setDbErrorMessage(err?.message || 'Gagal menyimpan Mapping Nama Sales, silakan coba lagi.');
    } finally {
      setIsSavingMysql(false);
    }
  };

  const handleEditMapping = (m: SalesNameMappingRecord) => {
    setEditingMappingId(m.id);
    setMapUserId(m.userId);
    setMapMasterName1(m.masterSalesName1 || '');
    setMapMasterName2(m.masterSalesName2 || '');
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleDeleteMapping = async (id: string) => {
    const prevSnapshot = [...salesMappings];
    setSalesMappings(salesMappings.filter(m => m.id !== id));
    setIsSavingMysql(true);
    setDbErrorMessage(null);
    try {
      await fetchJsonWithTimeout(`/api/sales-mappings/${encodeURIComponent(id)}`, { method: 'DELETE' }, 8000);
      showToast('Data Mapping Nama Sales berhasil dihapus.');
      await loadMappingsAndUsersFromMysql();
    } catch (err: any) {
      setSalesMappings(prevSnapshot);
      setDbErrorMessage(err?.message || 'Gagal menghapus data, silakan coba lagi.');
    } finally {
      setIsSavingMysql(false);
    }
  };

  const filteredMappings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return salesMappings;
    return salesMappings.filter(
      m =>
        m.userFullName.toLowerCase().includes(q) ||
        m.masterSalesName1.toLowerCase().includes(q) ||
        (m.masterSalesName2 || '').toLowerCase().includes(q) ||
        (m.userPhone || '').toLowerCase().includes(q)
    );
  }, [salesMappings, searchQuery]);

  return (
    <div className="space-y-4 w-full max-w-full bg-slate-50 p-1 sm:p-2 rounded-xl">
      {toastMessage && (
        <div className="fixed bottom-5 right-5 z-50 bg-blue-600 text-white px-4 py-2.5 rounded-xl border border-blue-700 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {dbErrorMessage && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-rose-700">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>Gagal memuat data: {dbErrorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadMappingsAndUsersFromMysql()}
            className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer self-start sm:self-auto"
          >
            Coba Lagi
          </button>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <Link2 className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
                  Mapping Nama Sales (1 Akun Marketing Offline = 2 Nama Penjual)
                </h1>
                {isSavingMysql && (
                  <span className="text-xs font-semibold text-blue-600">
                    &middot; Menyimpan data...
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Hubungkan akun User Management role Marketing Offline beserta Nomor WA untuk filter hak akses Validasi Faktur &amp; Penagihan.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onNavigateTab && (
              <>
                <button
                  type="button"
                  onClick={() => onNavigateTab('marketing_invoice_validation')}
                  className="px-3.5 py-2 rounded-xl bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
                >
                  <ClipboardCheck className="w-3.5 h-3.5" />
                  <span>Buka Validasi Faktur</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab('marketing_billing_app')}
                  className="px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
                >
                  <DollarSign className="w-3.5 h-3.5" />
                  <span>Buka Aplikasi Penagihan</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      <form
        onSubmit={handleSaveMapping}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4"
      >
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
          <div>
            <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
              {editingMappingId ? 'Perbarui Data Mapping Nama Sales' : 'Tambah Mapping Nama Sales Baru'}
            </h2>
            <p className="text-xs text-slate-500">
              Sumber akun diambil dari pengguna aktif dengan role Marketing Offline dan SPV Marketing Offline
            </p>
          </div>
          {editingMappingId && (
            <button
              type="button"
              onClick={() => {
                setEditingMappingId(null);
                setMapMasterName1('');
                setMapMasterName2('');
              }}
              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 cursor-pointer"
            >
              Batal Edit
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          <div className="md:col-span-4">
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1.5">
              Akun User Management (Marketing Offline / SPV Marketing Offline) *
            </label>
            <ModernValidationDropdown
              value={mapUserId}
              onChange={val => setMapUserId(val)}
              icon={<User className="w-3.5 h-3.5" />}
              searchable
              searchPlaceholder="Cari user Marketing Offline / SPV..."
              options={marketingOfflineUsers.map(u => {
                const roleLabel =
                  String(u.role || '').toLowerCase() === 'spv_marketing_offline'
                    ? 'SPV Marketing Offline'
                    : getUserRoleDisplayTitle(u.role) || 'Marketing Offline';
                return {
                  value: u.id,
                  label: u.fullName,
                  subLabel: `${roleLabel} • WA: ${u.phone || '-'}`,
                  badge: roleLabel,
                  badgeTone: String(u.role || '').toLowerCase() === 'spv_marketing_offline' ? 'blue' : 'emerald'
                };
              })}
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1.5">
              No. Telepon / WA Sales
            </label>
            <input
              type="text"
              readOnly
              value={selectedAccount?.phone || '-'}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono font-bold text-slate-800 dark:text-slate-200"
            />
          </div>

          <div className="md:col-span-3">
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1.5">
              Master Nama Sales 1 (Nama Penjual) *
            </label>
            <input
              type="text"
              required
              value={mapMasterName1}
              onChange={e => setMapMasterName1(e.target.value)}
              placeholder="Contoh: 17. ZAINAL LKT BALI"
              className="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-900 dark:text-white uppercase focus:outline-none focus:border-blue-600"
            />
          </div>

          <div className="md:col-span-3">
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1.5">
              Master Nama Sales 2 (Opsional)
            </label>
            <input
              type="text"
              value={mapMasterName2}
              onChange={e => setMapMasterName2(e.target.value)}
              placeholder="Contoh: 18. ZAINAL BANYUWANGI"
              className="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-900 dark:text-white uppercase focus:outline-none focus:border-blue-600"
            />
          </div>
        </div>

        <div className="flex items-center justify-end pt-1">
          <button
            type="submit"
            disabled={isSavingMysql}
            className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-extrabold flex items-center gap-2 transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{editingMappingId ? 'Simpan Perubahan Mapping' : 'Simpan Mapping Nama Sales'}</span>
          </button>
        </div>
      </form>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Daftar Mapping Nama Sales Aktif ({filteredMappings.length})
            </h3>
            <p className="text-xs text-slate-500">
              Daftar penghubung akun Marketing Offline dengan nama penjual pada faktur
            </p>
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Cari akun sales atau master nama..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-medium text-slate-900 focus:outline-none focus:border-blue-600 focus:bg-white"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-500 h-10">
                <th className="px-4">NO</th>
                <th className="px-4">AKUN USER MANAGEMENT</th>
                <th className="px-4">NO. TELEPON / WA SALES</th>
                <th className="px-4">MASTER NAMA SALES 1</th>
                <th className="px-4">MASTER NAMA SALES 2</th>
                <th className="px-4 text-right">AKSI</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {isLoadingMysql ? (
                <tr className="h-16">
                  <td colSpan={6} className="px-4 text-center text-slate-500">
                    Memuat data Mapping Nama Sales...
                  </td>
                </tr>
              ) : filteredMappings.length === 0 ? (
                <tr className="h-16">
                  <td colSpan={6} className="px-4 text-center text-slate-500">
                    Belum ada data Mapping Nama Sales.
                  </td>
                </tr>
              ) : (
                filteredMappings.map((m, idx) => {
                  const liveUser = marketingOfflineUsers.find(u => u.id === m.userId);
                  const phoneDisplay = liveUser?.phone || m.userPhone || '-';
                  const nameDisplay = liveUser?.fullName || m.userFullName;
                  const roleRaw = String(liveUser?.role || '').toLowerCase();
                  const roleLabel =
                    roleRaw === 'spv_marketing_offline'
                      ? 'SPV Marketing Offline'
                      : liveUser
                      ? getUserRoleDisplayTitle(liveUser.role) || 'Marketing Offline'
                      : 'Marketing Offline';
                  return (
                    <tr key={m.id} className="h-11 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="px-4 font-mono font-bold text-slate-500">{idx + 1}</td>
                      <td className="px-4 font-extrabold text-slate-900 dark:text-white whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span>{nameDisplay}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                              roleRaw === 'spv_marketing_offline'
                                ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800'
                                : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                            }`}
                          >
                            {roleLabel}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 font-mono font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                        {phoneDisplay}
                      </td>
                      <td className="px-4 font-extrabold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                        {m.masterSalesName1}
                      </td>
                      <td className="px-4 font-extrabold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {m.masterSalesName2 || '-'}
                      </td>
                      <td className="px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleEditMapping(m)}
                          className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/50 mr-1 cursor-pointer"
                        >
                          Ubah
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteMapping(m.id)}
                          className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                        >
                          Hapus
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// KOMPONEN UTAMA: VALIDASI FAKTUR & RINCIAN BARANG PENGIRIMAN
// ============================================================================
export const MarketingInvoiceValidationView: React.FC<{
  onNavigateTab?: (tab: string) => void;
}> = ({ onNavigateTab }) => {
  const tomorrowIso = useMemo(() => getTomorrowIso(), []);
  const todayIso = useMemo(() => getTodayIso(), []);
  const excelInputRef = useRef<HTMLInputElement | null>(null);

  const ADMIN_SALES_OPTIONS = useMemo(
    () => [
      { id: '__ADMIN_A__', label: '21. ADMIN A', aliases: ['21. ADMIN A', 'ADMIN A'] },
      { id: '__ADMIN_B__', label: '22. ADMIN B', aliases: ['22. ADMIN B', 'ADMIN B'] }
    ],
    []
  );

  // View Mode: 'table' (Tabel Utama) atau 'upload_excel' (Halaman Upload Excel & Panduan Kolom Terbaca)
  const [viewMode, setViewMode] = useState<'table' | 'upload_excel'>('table');

  // State khusus Halaman Upload Excel
  const [uploadTargetDate, setUploadTargetDate] = useState<string>(todayIso);
  const [uploadImportMode, setUploadImportMode] = useState<'merge' | 'replace'>('merge');
  const [confirmReplacePending, setConfirmReplacePending] = useState<boolean>(false);
  const [uploadFileName, setUploadFileName] = useState<string>('');
  const [uploadPreviewInvoices, setUploadPreviewInvoices] = useState<MarketingInvoiceValidationItem[]>([]);
  const [uploadSkippedEmptyRows, setUploadSkippedEmptyRows] = useState<number>(0);

  // Subscribe to User Management users, current logged-in user & active branch
  const [allUsers, setAllUsers] = useState<UserProfile[]>(() => logisticsStore.getUsers());
  const [currentUser, setCurrentUser] = useState<UserProfile>(() => logisticsStore.getCurrentUser());
  const [activeBranchId, setActiveBranchId] = useState<string>(() => branchStore.getSelectedOriginBranchId());
  useEffect(() => {
    const syncUsers = () => {
      setAllUsers([...logisticsStore.getUsers()]);
      setCurrentUser(logisticsStore.getCurrentUser());
    };
    const unsubUsers = logisticsStore.subscribe(syncUsers);
    const unsubBranch = branchStore.subscribe(() => {
      setActiveBranchId(branchStore.getSelectedOriginBranchId());
    });
    return () => {
      unsubUsers();
      unsubBranch();
    };
  }, []);

  // Hak akses khusus Super Admin & SPV Marketing (termasuk SPV Marketing Offline)
  const canManageInvoices = useMemo(() => {
    const r = String(currentUser?.role || '').toLowerCase().trim();
    const title = String(getUserRoleDisplayTitle(currentUser?.role) || '').toLowerCase().trim();
    return (
      r === 'super_admin' ||
      r === 'spv_marketing' ||
      r === 'spv_marketing_offline' ||
      title === 'super admin' ||
      title === 'spv marketing' ||
      title === 'spv marketing offline'
    );
  }, [currentUser]);
  const canViewAllSalesAccounts = canManageInvoices;
  const isPersonalSalesMode = !canManageInvoices;

  const activeBranchName = useMemo(
    () => branchStore.getBranchById(activeBranchId)?.name || 'Cabang Aktif',
    [activeBranchId]
  );

  // Hanya tampilkan user yang disetujui (Marketing Offline & SPV Marketing Offline)
  const validationUsers = useMemo(
    () => getEligibleMarketingSalesUsers(allUsers, activeBranchId),
    [allUsers, activeBranchId]
  );

  // Murni dari Server Database (/api/invoice-validations)
  const [records, setRecords] = useState<MarketingInvoiceValidationItem[]>([]);
  const [salesMappings, setSalesMappings] = useState<SalesNameMappingRecord[]>(DEFAULT_SALES_MAPPINGS);
  const [isLoadingMysql, setIsLoadingMysql] = useState<boolean>(true);
  const [isSyncingMysql, setIsSyncingMysql] = useState<boolean>(false);
  const [dbErrorMessage, setDbErrorMessage] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const isSuperAdmin = useMemo(
    () => String(currentUser?.role || '').toLowerCase().trim() === 'super_admin',
    [currentUser?.role]
  );

  // Filters (default otomatis Tanggal Hari Ini WIB YYYY-MM-DD)
  const [selectedDeliveryDate, setSelectedDeliveryDate] = useState<string>(() => getTodayIso());
  const [selectedSalesUserFilter, setSelectedSalesUserFilter] = useState<string>('ALL');
  const [selectedStatusFilter, setSelectedStatusFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Multi-select & Action Confirmation States (Validasi Semua & Super Admin Delete)
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<string[]>([]);
  const [confirmValidateAllOpen, setConfirmValidateAllOpen] = useState<boolean>(false);
  const [deleteConfirmState, setDeleteConfirmState] = useState<{
    mode: 'single' | 'bulk' | 'all';
    invoice?: MarketingInvoiceValidationItem;
    ids?: string[];
    deleteAllScope?: 'filtered_date' | 'entire_table';
  } | null>(null);

  useEffect(() => {
    if (isPersonalSalesMode && currentUser?.id) {
      setSelectedSalesUserFilter(currentUser.id);
      return;
    }
    const isAdminFilter = ADMIN_SALES_OPTIONS.some(a => a.id === selectedSalesUserFilter);
    if (
      selectedSalesUserFilter !== 'ALL' &&
      !isAdminFilter &&
      !validationUsers.some(u => u.id === selectedSalesUserFilter)
    ) {
      setSelectedSalesUserFilter('ALL');
    }
  }, [isPersonalSalesMode, currentUser?.id, activeBranchId, validationUsers, selectedSalesUserFilter, ADMIN_SALES_OPTIONS]);

  // Modal Tambah Faktur
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);

  useEffect(() => {
    if (!canManageInvoices) {
      if (viewMode === 'upload_excel') setViewMode('table');
      if (isFormModalOpen) setIsFormModalOpen(false);
    }
  }, [canManageInvoices, viewMode, isFormModalOpen]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formNoInvoice, setFormNoInvoice] = useState('');
  const [formDeliveryDate, setFormDeliveryDate] = useState(tomorrowIso);
  const [formCustomerName, setFormCustomerName] = useState('');
  const [formAreaName, setFormAreaName] = useState('BANYUWANGI');
  const [formPaymentCategory, setFormPaymentCategory] = useState<'COD' | 'TEMPO'>('TEMPO');
  const [formMasterSalesName, setFormMasterSalesName] = useState('17. ZAINAL LKT BALI');
  const [formSalesUserId, setFormSalesUserId] = useState(() => validationUsers[0]?.id || '');
  useEffect(() => {
    if (isPersonalSalesMode && currentUser?.id) {
      setFormSalesUserId(currentUser.id);
      return;
    }
    if (validationUsers.length === 0) {
      if (formSalesUserId) setFormSalesUserId('');
    } else if (!validationUsers.some(u => u.id === formSalesUserId)) {
      setFormSalesUserId(validationUsers[0].id);
    }
  }, [isPersonalSalesMode, currentUser?.id, validationUsers, formSalesUserId]);
  const [formStatus, setFormStatus] = useState<MarketingValidationStatus>('Menunggu Validasi');
  const [formNotes, setFormNotes] = useState('');
  const [formLineItems, setFormLineItems] = useState<InvoiceLineItem[]>([
    {
      id: 'LI-NEW-1',
      keteranganBarang: '',
      ktsFaktur: 1,
      satuan: 'ZAK',
      hargaSatuan: 0,
      persenDiskon: '',
      nominalDiskon: 0,
      totalHarga: 0
    }
  ]);

  // Modal Integrasi WhatsApp Sales
  const [waModalData, setWaModalData] = useState<{
    title: string;
    salesUserId?: string;
    salesName: string;
    masterSalesNames: string;
    salesWhatsapp: string;
    messageText: string;
    targetIds: string[];
  } | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  const resolveSalesInfo = (item: MarketingInvoiceValidationItem) =>
    resolveSalesFromMappings(
      item.masterSalesName || item.salesName,
      salesMappings,
      allUsers,
      item.salesUserId
    );

  const loadInvoiceValidationsFromMysql = async (dateFilterOverride?: string) => {
    setIsLoadingMysql(true);
    setDbErrorMessage(null);
    try {
      const effectiveDate =
        dateFilterOverride !== undefined
          ? normalizeIsoDate(dateFilterOverride)
          : normalizeIsoDate(selectedDeliveryDate);
      const params = new URLSearchParams();
      if (effectiveDate) params.set('date', effectiveDate);
      if (currentUser?.id) params.set('userId', currentUser.id);
      if (currentUser?.role) params.set('role', currentUser.role);
      const res = await fetchJsonWithTimeout<{
        success: boolean;
        records: MarketingInvoiceValidationItem[];
        salesMappings: SalesNameMappingRecord[];
      }>(
        `/api/invoice-validations?${params.toString()}`,
        {
          method: 'GET',
          headers: {
            'x-user-id': currentUser?.id || '',
            'x-user-role': currentUser?.role || ''
          }
        },
        8000
      );

      const normalized = (Array.isArray(res.records) ? res.records : [])
        .map((r: MarketingInvoiceValidationItem) => {
          const cleanDelivery = normalizeIsoDate(r.deliveryTomorrowDate) || normalizeIsoDate(r.invoiceDate);
          const cleanInvoice = normalizeIsoDate(r.invoiceDate) || cleanDelivery;
          return {
            ...r,
            invoiceDate: cleanInvoice,
            deliveryTomorrowDate: cleanDelivery,
            validationStatus: normalizeValidationStatus(r.validationStatus),
            lineItems: (Array.isArray(r.lineItems) ? r.lineItems : []).filter(
              li => (Number(li.totalHarga) || 0) > 0 || (Number(li.hargaSatuan) || 0) > 0
            )
          };
        })
        .filter((r: MarketingInvoiceValidationItem) => (Number(r.nominalTagihan) || 0) > 0);
      setRecords(normalized);

      if (Array.isArray(res.salesMappings)) {
        setSalesMappings(res.salesMappings);
        cachedSalesMappings = res.salesMappings;
      }
    } catch (err: any) {
      setDbErrorMessage(err?.message || 'Gagal memuat data Validasi Faktur, silakan coba lagi.');
    } finally {
      setIsLoadingMysql(false);
    }
  };

  const persistToMysql = async (
    nextRecords?: MarketingInvoiceValidationItem[],
    nextDeliveryDate?: string,
    importMode: 'merge' | 'replace' = 'merge',
    endpointUrl: '/api/invoice-validations/import' | '/api/invoice-validations' = '/api/invoice-validations/import'
  ) => {
    setIsSyncingMysql(true);
    setDbErrorMessage(null);
    try {
      const payload: Record<string, any> = {
        importMode
      };
      if (nextDeliveryDate) payload.deliveryDate = normalizeIsoDate(nextDeliveryDate);
      if (nextRecords) payload.invoices = nextRecords;
      await fetchJsonWithTimeout(
        endpointUrl,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        },
        12000
      );
    } catch (err: any) {
      setDbErrorMessage(err?.message || 'Gagal menyimpan data faktur, silakan coba lagi.');
      throw err;
    } finally {
      setIsSyncingMysql(false);
    }
  };

  useEffect(() => {
    void loadInvoiceValidationsFromMysql(selectedDeliveryDate);

    const handleMappingUpdated = (evt: Event) => {
      const customEvt = evt as CustomEvent<SalesNameMappingRecord[]>;
      if (Array.isArray(customEvt.detail)) {
        setSalesMappings(customEvt.detail);
      }
    };
    window.addEventListener(SALES_MAPPINGS_UPDATED_EVENT, handleMappingUpdated);
    return () => {
      window.removeEventListener(SALES_MAPPINGS_UPDATED_EVENT, handleMappingUpdated);
    };
  }, [currentUser?.id, currentUser?.role, selectedDeliveryDate]);

  // Parse file Excel pada Halaman Upload Excel (ArrayBuffer + deteksi header dinamis + Accurate split "Rp")
  const handleExcelFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadFileName(file.name);

    const reader = new FileReader();
    reader.onload = evt => {
      try {
        const buffer = evt.target?.result;
        if (!(buffer instanceof ArrayBuffer)) {
          showToast('Format file Excel tidak valid.');
          return;
        }
        const wb = XLSX.read(buffer, { type: 'array' });
        const wsName = wb.SheetNames[0];
        if (!wsName) {
          showToast('File Excel tidak memiliki sheet yang dapat dibaca.');
          return;
        }
        const ws = wb.Sheets[wsName];
        const rows: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });

        const normHdr = (v: any): string =>
          String(v || '')
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9%]+/g, ' ')
            .trim();

        // Deteksi koordinat header dinamis (10 kolom standar + Tanggal Faktur opsional)
        let headerRowIdx = -1;
        let colMap = {
          sales: -1,
          customer: -1,
          invoiceNo: -1,
          invoiceDate: -1,
          itemDesc: -1,
          qty: -1,
          unit: -1,
          price: -1,
          discPct: -1,
          total: -1,
          ket: -1
        };

        const scanLimit = Math.min(rows.length, 30);
        for (let r = 0; r < scanLimit; r++) {
          const row = rows[r];
          if (!Array.isArray(row)) continue;
          const nextMap = { ...colMap };
          row.forEach((cell, cIdx) => {
            const h = normHdr(cell);
            if (!h) return;
            if (nextMap.sales === -1 && (h === 'nama penjual' || h === 'nama sales' || h === 'penjual' || h === 'sales')) {
              nextMap.sales = cIdx;
            } else if (nextMap.customer === -1 && (h === 'nama pelanggan' || h === 'pelanggan' || h === 'customer')) {
              nextMap.customer = cIdx;
            } else if (nextMap.invoiceNo === -1 && (h === 'no faktur' || h === 'nomor faktur' || h === 'no invoice' || h === 'faktur')) {
              nextMap.invoiceNo = cIdx;
            } else if (nextMap.invoiceDate === -1 && (h === 'tanggal faktur' || h === 'tgl faktur' || h === 'tanggal')) {
              nextMap.invoiceDate = cIdx;
            } else if (nextMap.itemDesc === -1 && (h === 'keterangan barang' || h === 'nama barang' || h === 'barang' || h === 'item')) {
              nextMap.itemDesc = cIdx;
            } else if (nextMap.qty === -1 && (h === 'kts faktur' || h === 'kts' || h === 'qty' || h === 'kuantitas')) {
              nextMap.qty = cIdx;
            } else if (nextMap.unit === -1 && (h === 'sat' || h === 'satuan' || h === 'unit')) {
              nextMap.unit = cIdx;
            } else if (nextMap.price === -1 && (h === 'harga' || h === 'harga satuan')) {
              nextMap.price = cIdx;
            } else if (nextMap.discPct === -1 && (h === '%' || h === 'persen' || h === 'diskon %' || h === 'disc %')) {
              nextMap.discPct = cIdx;
            } else if (nextMap.total === -1 && (h === 'total harga' || h === 'total' || h === 'subtotal')) {
              nextMap.total = cIdx;
            } else if (nextMap.ket === -1 && (h === 'ket' || h === 'keterangan' || h === 'area' || h === 'catatan')) {
              nextMap.ket = cIdx;
            }
          });

          const hits = [nextMap.sales, nextMap.customer, nextMap.invoiceNo, nextMap.itemDesc].filter(x => x >= 0).length;
          if (hits >= 3) {
            headerRowIdx = r;
            colMap = nextMap;
            break;
          }
        }

        // Diagnostik header hilang bila format kolom Excel tidak terbaca
        if (headerRowIdx === -1) {
          const probeText = rows
            .slice(0, 15)
            .flat()
            .map(v => normHdr(v))
            .filter(Boolean);
          const missingHeaders: string[] = [];
          if (!probeText.some(h => h.includes('penjual') || h.includes('sales'))) missingHeaders.push('Nama Penjual');
          if (!probeText.some(h => h.includes('pelanggan') || h.includes('customer'))) missingHeaders.push('Nama Pelanggan');
          if (!probeText.some(h => h.includes('faktur') || h.includes('invoice'))) missingHeaders.push('No Faktur');
          if (!probeText.some(h => h.includes('keterangan barang') || h.includes('nama barang'))) missingHeaders.push('Keterangan Barang');
          showToast(
            missingHeaders.length > 0
              ? `Header kolom Excel tidak lengkap. Kolom wajib tidak ditemukan: ${missingHeaders.join(', ')}.`
              : 'Baris header 10 kolom faktur tidak terdeteksi di 30 baris pertama Excel.'
          );
          setUploadPreviewInvoices([]);
          setUploadSkippedEmptyRows(0);
          return;
        }

        // Fallback posisi relatif bila salah satu kolom opsional tidak punya label eksplisit
        if (colMap.qty === -1 && colMap.itemDesc >= 0) colMap.qty = colMap.itemDesc + 1;
        if (colMap.unit === -1 && colMap.qty >= 0) colMap.unit = colMap.qty + 1;
        if (colMap.price === -1 && colMap.unit >= 0) colMap.price = colMap.unit + 1;
        if (colMap.discPct === -1 && colMap.price >= 0) colMap.discPct = colMap.price + 1;
        if (colMap.total === -1 && colMap.discPct >= 0) colMap.total = colMap.discPct + 1;
        if (colMap.ket === -1 && colMap.total >= 0) colMap.ket = colMap.total + 1;

        const parseNum = (val: any): number => {
          if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
          const raw = String(val || '').trim();
          if (!raw || raw === '-' || raw.toLowerCase() === 'rp -' || raw.toLowerCase() === 'rp-' || raw.toLowerCase() === 'rp') {
            return 0;
          }
          // Handle US vs ID decimal/thousands neatly
          const noRp = raw.replace(/Rp/gi, '').replace(/\s+/g, '');
          const normalized = /^\d{1,3}(\.\d{3})+(,\d+)?$/.test(noRp)
            ? noRp.replace(/\./g, '').replace(/,/g, '.')
            : noRp.replace(/,/g, '').replace(/[^\d.-]/g, '');
          const n = parseFloat(normalized);
          return Number.isFinite(n) ? n : 0;
        };

        // Accurate export sering memisah "Rp" di sel colIndex dan angka nominal di sel colIndex + 1
        const parseCurrencyWithSplitRp = (row: any[], colIdx: number): number => {
          if (colIdx < 0 || colIdx >= row.length) return 0;
          const cellVal = row[colIdx];
          const rawStr = String(cellVal ?? '').trim();
          if (/^rp\.?$/i.test(rawStr) || (rawStr === '' && colIdx + 1 < row.length)) {
            const nextVal = parseNum(row[colIdx + 1]);
            if (nextVal > 0) return nextVal;
          }
          const direct = parseNum(cellVal);
          if (direct === 0 && colIdx + 1 < row.length) {
            const nextRaw = String(row[colIdx + 1] ?? '').trim();
            if (/^[\d.,]+$/.test(nextRaw)) {
              return parseNum(row[colIdx + 1]);
            }
          }
          return direct;
        };

        const parseExcelDate = (val: any): string => {
          if (typeof val === 'number' && val > 25000 && val < 80000) {
            const d = XLSX.SSF.parse_date_code(val);
            if (d && d.y && d.m && d.d) {
              return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
            }
          }
          const s = String(val || '').trim();
          if (!s) return '';
          if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
          const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
          if (dmy) {
            const yr = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
            return `${yr}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
          }
          return '';
        };

        let currentSales = '';
        let currentCustomer = '';
        let currentInvoiceNo = '';
        let currentInvoiceDate = todayIso;
        let skippedZeroNominal = 0;
        const invoiceMap = new Map<string, MarketingInvoiceValidationItem>();

        for (let rIdx = headerRowIdx + 1; rIdx < rows.length; rIdx++) {
          const row = rows[rIdx];
          if (!Array.isArray(row) || row.length === 0) continue;

          const rawSales = colMap.sales >= 0 ? String(row[colMap.sales] || '').trim() : '';
          const rawCustomer = colMap.customer >= 0 ? String(row[colMap.customer] || '').trim() : '';
          const rawInvoiceNo = colMap.invoiceNo >= 0 ? String(row[colMap.invoiceNo] || '').trim() : '';
          const rawItemDesc = colMap.itemDesc >= 0 ? String(row[colMap.itemDesc] || '').trim() : '';
          const rawInvDate = colMap.invoiceDate >= 0 ? parseExcelDate(row[colMap.invoiceDate]) : '';

          if (
            normHdr(rawSales) === 'nama penjual' ||
            normHdr(rawInvoiceNo) === 'no faktur' ||
            normHdr(rawItemDesc) === 'keterangan barang'
          ) {
            continue;
          }

          if (rawSales) currentSales = rawSales.toUpperCase();
          if (rawCustomer) currentCustomer = rawCustomer.toUpperCase();
          if (rawInvoiceNo) currentInvoiceNo = rawInvoiceNo.toUpperCase();
          if (rawInvDate) currentInvoiceDate = rawInvDate;

          if (!currentInvoiceNo || !rawItemDesc) continue;
          if (/^(total|subtotal|grand total)$/i.test(rawItemDesc)) continue;

          const kts = parseNum(colMap.qty >= 0 ? row[colMap.qty] : 0);
          const sat = String(colMap.unit >= 0 ? row[colMap.unit] || 'PAK' : 'PAK').trim().toUpperCase();
          const hargaSatuan = parseCurrencyWithSplitRp(row, colMap.price);
          const persenVal = parseNum(colMap.discPct >= 0 ? row[colMap.discPct] : 0);
          const persenRaw = persenVal > 0 ? persenVal : '';
          const rawTotalHarga = parseCurrencyWithSplitRp(row, colMap.total);
          const ketCol10 = String(colMap.ket >= 0 ? row[colMap.ket] || '' : '').trim().toUpperCase();
          const diskon =
            persenVal > 0 && kts > 0 && hargaSatuan > 0
              ? Math.round((kts * hargaSatuan * persenVal) / 100)
              : 0;
          const computedTotal =
            rawTotalHarga > 0
              ? rawTotalHarga
              : kts > 0 && hargaSatuan > 0
              ? Math.max(0, kts * hargaSatuan - diskon)
              : 0;

          if (computedTotal <= 0 && hargaSatuan <= 0) {
            skippedZeroNominal += 1;
            continue;
          }

          const lineItem: InvoiceLineItem = {
            id: `LI-XLS-${Date.now()}-${rIdx}`,
            keteranganBarang: rawItemDesc.toUpperCase(),
            ktsFaktur: kts > 0 ? kts : 1,
            satuan: sat || 'PAK',
            hargaSatuan: hargaSatuan > 0 ? hargaSatuan : computedTotal,
            persenDiskon: persenRaw,
            nominalDiskon: diskon > 0 ? diskon : 0,
            totalHarga: computedTotal
          };

          const existing = invoiceMap.get(currentInvoiceNo);
          if (existing) {
            existing.lineItems = [...(existing.lineItems || []), lineItem];
            existing.nominalTagihan = existing.lineItems.reduce((s, l) => s + l.totalHarga, 0);
            existing.itemSummary = existing.lineItems.map(l => l.keteranganBarang).join(', ');
          } else {
            const targetIso = normalizeIsoDate(uploadTargetDate) || todayIso;
            const tempRecord: MarketingInvoiceValidationItem = {
              id: `MIV-XLS-${Date.now()}-${rIdx}`,
              noInvoice: currentInvoiceNo,
              invoiceDate: targetIso,
              deliveryTomorrowDate: targetIso,
              customerName: currentCustomer || 'PELANGGAN',
              areaName: ketCol10 || 'BANYUWANGI',
              paymentCategory: 'TEMPO',
              nominalTagihan: computedTotal,
              itemSummary: lineItem.keteranganBarang,
              masterSalesName: currentSales,
              salesName: currentSales,
              salesWhatsapp: '0813-4455-6677',
              validationStatus: 'Menunggu Validasi',
              marketingNotes: ketCol10 || 'Diimpor dari file Excel Validasi Faktur',
              lineItems: [lineItem]
            };
            const resolved = resolveSalesInfo(tempRecord);
            tempRecord.salesUserId = resolved.userId;
            tempRecord.salesName = resolved.userFullName;
            tempRecord.salesWhatsapp = resolved.userPhone;
            invoiceMap.set(currentInvoiceNo, tempRecord);
          }
        }

        const parsedInvoices = Array.from(invoiceMap.values()).filter(inv => inv.nominalTagihan > 0);
        setUploadPreviewInvoices(parsedInvoices);
        setUploadSkippedEmptyRows(skippedZeroNominal);
        setConfirmReplacePending(false);

        if (parsedInvoices.length === 0) {
          showToast('Tidak ditemukan baris faktur dengan nominal valid pada file Excel tersebut.');
        } else {
          showToast(
            `${parsedInvoices.length} faktur valid terbaca dari file Excel${
              skippedZeroNominal > 0 ? ` (${skippedZeroNominal} baris nominal kosong dilewati)` : ''
            }.`
          );
        }
      } catch (err) {
        console.warn('[Excel Import Error]', err);
        showToast('Gagal membaca file Excel. Pastikan format kolom sesuai panduan.');
      } finally {
        if (excelInputRef.current) excelInputRef.current.value = '';
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const executeSaveUploadedExcelToMysql = async () => {
    if (uploadPreviewInvoices.length === 0) return;
    const targetIso = normalizeIsoDate(uploadTargetDate) || todayIso;
    const syncedWithDate = uploadPreviewInvoices.map(inv => ({
      ...inv,
      invoiceDate: targetIso,
      deliveryTomorrowDate: targetIso
    }));
    setIsSyncingMysql(true);
    setDbErrorMessage(null);
    try {
      await fetchJsonWithTimeout(
        '/api/invoice-validations/import',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            deliveryDate: targetIso,
            importMode: uploadImportMode,
            invoices: syncedWithDate
          })
        },
        12000
      );
      setSelectedDeliveryDate(targetIso);
      await loadInvoiceValidationsFromMysql(targetIso);
      showToast(
        `${syncedWithDate.length} faktur berhasil disimpan (${
          uploadImportMode === 'replace' ? 'Timpa Data' : 'Gabungkan Data'
        }) untuk tanggal ${formatReadableDate(targetIso)}.`
      );
      setUploadPreviewInvoices([]);
      setUploadFileName('');
      setConfirmReplacePending(false);
      setViewMode('table');
    } catch (err: any) {
      setDbErrorMessage(err?.message || 'Gagal mengimpor file Excel, silakan coba lagi.');
    } finally {
      setIsSyncingMysql(false);
    }
  };

  const handleConfirmSaveUploadedExcel = () => {
    if (!canManageInvoices) {
      showToast('Hanya Super Admin dan SPV Marketing yang dapat mengunggah data faktur.');
      return;
    }
    if (uploadPreviewInvoices.length === 0 || isSyncingMysql) return;
    if (uploadImportMode === 'replace' && !confirmReplacePending) {
      setConfirmReplacePending(true);
      return;
    }
    void executeSaveUploadedExcelToMysql();
  };

  // Scoping per akun: Akun Sales hanya melihat faktur miliknya; Admin/SPV melihat semua & bisa filter per akun
  const accountScopedRecords = useMemo(() => {
    const validPositive = records.filter(item => (Number(item.nominalTagihan) || 0) > 0);
    if (!isPersonalSalesMode) {
      return validPositive;
    }
    return validPositive.filter(item =>
      doesInvoiceBelongToUser(item, currentUser, salesMappings, allUsers)
    );
  }, [records, isPersonalSalesMode, currentUser, salesMappings, allUsers]);

  const matchesAdminSellerFilter = (item: MarketingInvoiceValidationItem, adminOptionId: string): boolean => {
    const adminDef = ADMIN_SALES_OPTIONS.find(a => a.id === adminOptionId);
    if (!adminDef) return false;
    const mUpper = String(item.masterSalesName || item.salesName || '').trim().toUpperCase();
    const sUpper = String(item.salesName || '').trim().toUpperCase();
    return adminDef.aliases.some(alias => mUpper === alias || sUpper === alias || mUpper.includes(alias));
  };

  // Ringkasan distribusi faktur per Akun Sales (untuk dropdown Admin/SPV)
  const salesAccountSummary = useMemo(() => {
    const countMap = new Map<string, { label: string; count: number; total: number }>();
    accountScopedRecords.forEach(item => {
      if (selectedDeliveryDate && normalizeIsoDate(item.deliveryTomorrowDate) !== selectedDeliveryDate) return;
      const matchedAdmin = ADMIN_SALES_OPTIONS.find(a => matchesAdminSellerFilter(item, a.id));
      if (matchedAdmin) {
        const prevAdmin = countMap.get(matchedAdmin.id);
        if (prevAdmin) {
          prevAdmin.count += 1;
          prevAdmin.total += Number(item.nominalTagihan) || 0;
        } else {
          countMap.set(matchedAdmin.id, {
            label: matchedAdmin.label,
            count: 1,
            total: Number(item.nominalTagihan) || 0
          });
        }
        return;
      }
      const res = resolveSalesInfo(item);
      const key = res.userId || res.userFullName;
      const prev = countMap.get(key);
      if (prev) {
        prev.count += 1;
        prev.total += Number(item.nominalTagihan) || 0;
      } else {
        countMap.set(key, {
          label: res.userFullName,
          count: 1,
          total: Number(item.nominalTagihan) || 0
        });
      }
    });
    return countMap;
  }, [accountScopedRecords, selectedDeliveryDate, salesMappings, allUsers, ADMIN_SALES_OPTIONS]);

  const currentUserMasterLabel = useMemo(() => {
    const userFullLower = String(currentUser?.fullName || '').trim().toLowerCase();
    const mapped = salesMappings.filter(
      m =>
        m.userId === currentUser?.id ||
        (userFullLower && String(m.userFullName || '').trim().toLowerCase() === userFullLower)
    );
    const names = mapped
      .flatMap(m => [m.masterSalesName1, m.masterSalesName2])
      .filter(Boolean);
    return names.length > 0 ? names.join(' / ') : currentUser?.fullName || '';
  }, [currentUser, salesMappings]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = accountScopedRecords.filter(item => {
      const resolved = resolveSalesInfo(item);
      const itemStatus = normalizeValidationStatus(item.validationStatus);

      if (selectedDeliveryDate && normalizeIsoDate(item.deliveryTomorrowDate) !== selectedDeliveryDate) {
        return false;
      }

      if (!isPersonalSalesMode && selectedSalesUserFilter !== 'ALL') {
        if (ADMIN_SALES_OPTIONS.some(a => a.id === selectedSalesUserFilter)) {
          if (!matchesAdminSellerFilter(item, selectedSalesUserFilter)) return false;
        } else {
          const targetUser = allUsers.find(u => u.id === selectedSalesUserFilter);
          const matchesUser = targetUser
            ? doesInvoiceBelongToUser(item, targetUser, salesMappings, allUsers)
            : resolved.userId === selectedSalesUserFilter ||
              resolved.userFullName.toLowerCase() === selectedSalesUserFilter.toLowerCase() ||
              resolved.masterSalesName.toLowerCase() === selectedSalesUserFilter.toLowerCase();
          if (!matchesUser) return false;
        }
      }

      if (selectedStatusFilter !== 'ALL' && itemStatus !== selectedStatusFilter) {
        return false;
      }

      if (q) {
        const matchInv = item.noInvoice.toLowerCase().includes(q);
        const matchCust = item.customerName.toLowerCase().includes(q);
        const matchMasterSales = resolved.masterSalesName.toLowerCase().includes(q);
        const matchUserSales = resolved.userFullName.toLowerCase().includes(q);
        const matchBarang =
          item.itemSummary.toLowerCase().includes(q) ||
          (item.lineItems || []).some(li => li.keteranganBarang.toLowerCase().includes(q));
        if (!matchInv && !matchCust && !matchMasterSales && !matchUserSales && !matchBarang) {
          return false;
        }
      }
      return true;
    });

    // Kelompokkan per Akun Sales agar faktur dari Excel campuran rapi per masing-masing Sales
    return [...list].sort((a, b) => {
      const ra = resolveSalesInfo(a);
      const rb = resolveSalesInfo(b);
      const ka = (ra.userFullName || ra.masterSalesName || '').toUpperCase();
      const kb = (rb.userFullName || rb.masterSalesName || '').toUpperCase();
      if (ka !== kb) return ka.localeCompare(kb);
      const ma = (ra.masterSalesName || '').toUpperCase();
      const mb = (rb.masterSalesName || '').toUpperCase();
      if (ma !== mb) return ma.localeCompare(mb);
      return a.customerName.localeCompare(b.customerName);
    });
  }, [
    accountScopedRecords,
    isPersonalSalesMode,
    salesMappings,
    allUsers,
    selectedDeliveryDate,
    selectedSalesUserFilter,
    selectedStatusFilter,
    searchQuery,
    ADMIN_SALES_OPTIONS
  ]);

  // Flatten invoices into rows — filtering out any line items with empty/zero nominal!
  const flattenedExcelRows = useMemo(() => {
    const rows: Array<{
      rowKey: string;
      invoice: MarketingInvoiceValidationItem;
      resolvedSales: ReturnType<typeof resolveSalesInfo>;
      lineItem: InvoiceLineItem;
      isFirstOfSales: boolean;
      isFirstOfCustomer: boolean;
      isFirstOfInvoice: boolean;
      invoiceLineCount: number;
    }> = [];

    let prevSalesKey = '';
    let prevCustomerKey = '';
    let prevInvoiceKey = '';

    filteredRecords.forEach(inv => {
      const resolvedSales = resolveSalesInfo(inv);
      const rawLines: InvoiceLineItem[] =
        Array.isArray(inv.lineItems) && inv.lineItems.length > 0
          ? inv.lineItems
          : [
              {
                id: `${inv.id}-LI-0`,
                keteranganBarang: inv.itemSummary || 'BARANG KEMASAN',
                ktsFaktur: 1,
                satuan: 'CRT',
                hargaSatuan: inv.nominalTagihan || 0,
                persenDiskon: '',
                nominalDiskon: 0,
                totalHarga: inv.nominalTagihan || 0
              }
            ];

      // Request 4: Nominal kosongan / 0 tidak dimasukkan ke dalam tabel
      const validLines = rawLines.filter(
        li => (Number(li.totalHarga) || 0) > 0 || (Number(li.hargaSatuan) || 0) > 0
      );
      if (validLines.length === 0) return;

      const salesKey = resolvedSales.masterSalesName.toUpperCase();
      const customerKey = `${salesKey}__${inv.customerName.toUpperCase()}`;
      const invoiceKey = `${customerKey}__${inv.noInvoice.toUpperCase()}`;

      validLines.forEach((li, idx) => {
        const isFirstOfSales = salesKey !== prevSalesKey;
        const isFirstOfCustomer = customerKey !== prevCustomerKey;
        const isFirstOfInvoice = invoiceKey !== prevInvoiceKey && idx === 0;

        rows.push({
          rowKey: `${inv.id}-${li.id}-${idx}`,
          invoice: inv,
          resolvedSales,
          lineItem: li,
          isFirstOfSales,
          isFirstOfCustomer,
          isFirstOfInvoice,
          invoiceLineCount: validLines.length
        });

        prevSalesKey = salesKey;
        prevCustomerKey = customerKey;
        prevInvoiceKey = invoiceKey;
      });
    });

    return rows;
  }, [filteredRecords, salesMappings, allUsers]);

  const stats = useMemo(() => {
    const totalInvoices = filteredRecords.length;
    const totalItems = flattenedExcelRows.length;
    const validated = filteredRecords.filter(
      r => normalizeValidationStatus(r.validationStatus) === 'Tervalidasi Siap Kirim'
    ).length;
    const pending = filteredRecords.filter(
      r => normalizeValidationStatus(r.validationStatus) === 'Menunggu Validasi'
    ).length;
    const revision = filteredRecords.filter(
      r => normalizeValidationStatus(r.validationStatus) === 'Revisi'
    ).length;
    return { totalInvoices, totalItems, validated, pending, revision };
  }, [filteredRecords, flattenedExcelRows]);

  const pendingFilteredInvoices = useMemo(
    () =>
      filteredRecords.filter(
        r => normalizeValidationStatus(r.validationStatus) === 'Menunggu Validasi'
      ),
    [filteredRecords]
  );

  // Keep selectedInvoiceIds clean & scoped to currently visible filteredRecords
  useEffect(() => {
    const visibleSet = new Set(filteredRecords.map(r => r.id));
    setSelectedInvoiceIds(prev => {
      const next = prev.filter(id => visibleSet.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [filteredRecords]);

  const selectedIdSet = useMemo(() => new Set(selectedInvoiceIds), [selectedInvoiceIds]);
  const allFilteredSelected =
    filteredRecords.length > 0 && filteredRecords.every(r => selectedIdSet.has(r.id));

  const toggleSelectInvoice = (id: string) => {
    if (!isSuperAdmin) return;
    setSelectedInvoiceIds(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    );
  };

  const toggleSelectAllFiltered = () => {
    if (!isSuperAdmin || filteredRecords.length === 0) return;
    if (allFilteredSelected) {
      setSelectedInvoiceIds([]);
    } else {
      setSelectedInvoiceIds(filteredRecords.map(r => r.id));
    }
  };

  const handleQuickStatusUpdate = async (id: string, nextStatus: MarketingValidationStatus) => {
    const prevSnapshot = [...records];
    const validatorName = currentUser?.fullName || 'Tim Marketing Offline';
    const nowIso = new Date().toISOString();

    const next = records.map(item =>
      item.id === id
        ? {
            ...item,
            validationStatus: nextStatus,
            validatedBy: validatorName,
            validatedAt: nowIso
          }
        : item
    );
    setRecords(next);
    setIsSyncingMysql(true);
    setDbErrorMessage(null);
    try {
      await fetchJsonWithTimeout(
        `/api/invoice-validations/${encodeURIComponent(id)}/status`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            validationStatus: nextStatus,
            validatedBy: validatorName,
            validatedAt: nowIso
          })
        },
        8000
      );
      showToast(`Status faktur diperbarui menjadi "${nextStatus}".`);
    } catch (err: any) {
      setRecords(prevSnapshot);
      setDbErrorMessage(err?.message || 'Gagal memperbarui status faktur, silakan coba lagi.');
    } finally {
      setIsSyncingMysql(false);
    }
  };

  const handleExecuteValidateAll = async () => {
    if (!canManageInvoices) {
      setConfirmValidateAllOpen(false);
      return;
    }
    const targetIds = pendingFilteredInvoices.map(inv => inv.id);
    if (targetIds.length === 0) {
      setConfirmValidateAllOpen(false);
      return;
    }

    const prevSnapshot = [...records];
    const validatorName = currentUser?.fullName || 'Tim Marketing Offline';
    const nowIso = new Date().toISOString();
    const targetSet = new Set(targetIds);

    setRecords(prev =>
      prev.map(inv =>
        targetSet.has(inv.id)
          ? {
              ...inv,
              validationStatus: 'Tervalidasi Siap Kirim',
              validatedBy: validatorName,
              validatedAt: nowIso
            }
          : inv
      )
    );
    setIsSyncingMysql(true);
    setDbErrorMessage(null);
    try {
      const res = await fetchJsonWithTimeout<{ success: boolean; updatedCount: number }>(
        '/api/invoice-validations/validate-all',
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetIds,
            deliveryDate: selectedDeliveryDate || undefined,
            validatedBy: validatorName
          })
        },
        12000
      );
      setConfirmValidateAllOpen(false);
      const count = Number(res?.updatedCount ?? targetIds.length);
      showToast(`${count} faktur berhasil divalidasi menjadi "Tervalidasi Siap Kirim".`);
      await loadInvoiceValidationsFromMysql();
    } catch (err: any) {
      setRecords(prevSnapshot);
      setDbErrorMessage(err?.message || 'Gagal menjalankan Validasi Semua, silakan coba lagi.');
    } finally {
      setIsSyncingMysql(false);
    }
  };

  const handleExecuteDeleteConfirmed = async () => {
    if (!deleteConfirmState || !isSuperAdmin) return;
    const prevSnapshot = [...records];
    setIsSyncingMysql(true);
    setDbErrorMessage(null);

    try {
      if (deleteConfirmState.mode === 'single' && deleteConfirmState.invoice) {
        const targetInv = deleteConfirmState.invoice;
        setRecords(prev => prev.filter(r => r.id !== targetInv.id));
        setSelectedInvoiceIds(prev => prev.filter(id => id !== targetInv.id));
        await fetchJsonWithTimeout(
          `/api/invoice-validations/${encodeURIComponent(targetInv.id)}`,
          { method: 'DELETE' },
          10000
        );
        showToast(`Faktur ${targetInv.noInvoice} berhasil dihapus permanen.`);
      } else if (deleteConfirmState.mode === 'bulk') {
        const idsToDelete = deleteConfirmState.ids || selectedInvoiceIds;
        if (idsToDelete.length > 0) {
          const idSet = new Set(idsToDelete);
          setRecords(prev => prev.filter(r => !idSet.has(r.id)));
          setSelectedInvoiceIds([]);
          const res = await fetchJsonWithTimeout<{ success: boolean; deletedCount: number }>(
            '/api/invoice-validations/bulk-delete',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ids: idsToDelete })
            },
            12000
          );
          const count = Number(res?.deletedCount ?? idsToDelete.length);
          showToast(`${count} faktur terpilih berhasil dihapus permanen.`);
        }
      } else if (deleteConfirmState.mode === 'all') {
        const scopeDate =
          deleteConfirmState.deleteAllScope === 'filtered_date' && selectedDeliveryDate
            ? selectedDeliveryDate
            : '';
        if (scopeDate) {
          setRecords(prev =>
            prev.filter(r => normalizeIsoDate(r.deliveryTomorrowDate) !== scopeDate)
          );
        } else {
          setRecords([]);
        }
        setSelectedInvoiceIds([]);
        const query = scopeDate ? `?deliveryDate=${encodeURIComponent(scopeDate)}` : '';
        const res = await fetchJsonWithTimeout<{ success: boolean; deletedCount: number }>(
          `/api/invoice-validations/all${query}`,
          { method: 'DELETE' },
          12000
        );
        const count = Number(res?.deletedCount ?? 0);
        showToast(
          scopeDate
            ? `${count} faktur pada tanggal ${formatReadableDate(scopeDate)} berhasil dihapus.`
            : `${count} seluruh data faktur berhasil dihapus permanen.`
        );
      }
      setDeleteConfirmState(null);
      await loadInvoiceValidationsFromMysql();
    } catch (err: any) {
      setRecords(prevSnapshot);
      setDbErrorMessage(err?.message || 'Gagal menghapus data faktur, silakan coba lagi.');
    } finally {
      setIsSyncingMysql(false);
    }
  };

  const openAddModal = () => {
    if (!canManageInvoices) {
      showToast('Hanya Super Admin dan SPV Marketing yang dapat menambah faktur.');
      return;
    }
    setEditingId(null);
    const nextNum = String(records.length + 1390).padStart(4, '0');
    const lockedUser = isPersonalSalesMode ? currentUser : validationUsers[0];
    const firstMap =
      salesMappings.find(m => m.userId === lockedUser?.id) ||
      (isPersonalSalesMode ? undefined : salesMappings[0]);
    setFormNoInvoice(`FJ02-1126-${nextNum}`);
    setFormDeliveryDate(selectedDeliveryDate || tomorrowIso);
    setFormCustomerName('');
    setFormAreaName('BANYUWANGI');
    setFormPaymentCategory('TEMPO');
    setFormSalesUserId(firstMap?.userId || lockedUser?.id || '');
    setFormMasterSalesName(
      firstMap?.masterSalesName1 || lockedUser?.fullName?.toUpperCase() || 'SALES MARKETING'
    );
    setFormStatus('Menunggu Validasi');
    setFormNotes('');
    setFormLineItems([
      {
        id: `LI-NEW-${Date.now()}`,
        keteranganBarang: '',
        ktsFaktur: 1,
        satuan: 'ZAK',
        hargaSatuan: 0,
        persenDiskon: '',
        nominalDiskon: 0,
        totalHarga: 0
      }
    ]);
    setIsFormModalOpen(true);
  };

  const handleAddLineItemRow = () => {
    setFormLineItems(prev => [
      ...prev,
      {
        id: `LI-NEW-${Date.now()}-${prev.length}`,
        keteranganBarang: '',
        ktsFaktur: 1,
        satuan: 'PAK',
        hargaSatuan: 0,
        persenDiskon: '',
        nominalDiskon: 0,
        totalHarga: 0
      }
    ]);
  };

  const handleUpdateLineItemRow = (index: number, field: keyof InvoiceLineItem, value: any) => {
    setFormLineItems(prev =>
      prev.map((li, i) => {
        if (i !== index) return li;
        const updated = { ...li, [field]: value };
        const kts = Number(updated.ktsFaktur) || 0;
        const harga = Number(updated.hargaSatuan) || 0;
        const pct = Number(updated.persenDiskon) || 0;
        if (field === 'ktsFaktur' || field === 'hargaSatuan' || field === 'persenDiskon') {
          const discNominal = pct > 0 ? Math.round((kts * harga * pct) / 100) : Number(updated.nominalDiskon) || 0;
          updated.nominalDiskon = discNominal;
          updated.totalHarga = Math.max(0, kts * harga - discNominal);
        } else if (field === 'nominalDiskon') {
          const discNominal = Number(value) || 0;
          updated.totalHarga = Math.max(0, kts * harga - discNominal);
        }
        return updated;
      })
    );
  };

  const handleRemoveLineItemRow = (index: number) => {
    setFormLineItems(prev => (prev.length > 1 ? prev.filter((_, i) => i !== index) : prev));
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageInvoices) {
      showToast('Hanya Super Admin dan SPV Marketing yang dapat menambah faktur.');
      return;
    }
    if (!formNoInvoice.trim() || !formCustomerName.trim()) return;

    // Nominal kosongan tidak dimasukkan ke dalam data tabel
    const validLines = formLineItems
      .filter(
        li =>
          li.keteranganBarang.trim().length > 0 &&
          ((Number(li.totalHarga) || 0) > 0 || (Number(li.hargaSatuan) || 0) > 0)
      )
      .map(li => {
        const kts = Number(li.ktsFaktur) || 1;
        const harga = Number(li.hargaSatuan) || 0;
        const disc = Math.max(0, Number(li.nominalDiskon) || 0);
        const total = Number(li.totalHarga) > 0 ? Number(li.totalHarga) : Math.max(0, kts * harga - disc);
        return {
          ...li,
          keteranganBarang: li.keteranganBarang.trim().toUpperCase(),
          satuan: (li.satuan || 'PAK').trim().toUpperCase(),
          ktsFaktur: kts,
          hargaSatuan: harga,
          nominalDiskon: disc,
          totalHarga: total
        };
      });

    if (validLines.length === 0) {
      showToast('Masukkan minimal 1 baris barang dengan Harga Satuan / Total Harga lebih dari Rp 0.');
      return;
    }

    const totalTagihan = validLines.reduce((acc, l) => acc + (Number(l.totalHarga) || 0), 0);
    const summaryText = validLines.map(l => l.keteranganBarang).join(', ');

    const selectedUser = isPersonalSalesMode
      ? currentUser
      : allUsers.find(u => u.id === formSalesUserId);
    const validatorName = currentUser?.fullName || 'Tim Marketing Offline';

    const uniformDate = normalizeIsoDate(formDeliveryDate) || todayIso;
    const payload: MarketingInvoiceValidationItem = {
      id: editingId || `MIV-${Date.now()}`,
      noInvoice: formNoInvoice.trim().toUpperCase(),
      invoiceDate: uniformDate,
      deliveryTomorrowDate: uniformDate,
      customerName: formCustomerName.trim().toUpperCase(),
      areaName: formAreaName.trim().toUpperCase() || 'BANYUWANGI',
      paymentCategory: formPaymentCategory,
      nominalTagihan: totalTagihan,
      itemSummary: summaryText,
      masterSalesName: formMasterSalesName.trim().toUpperCase() || selectedUser?.fullName.toUpperCase() || 'SALES',
      salesName: selectedUser?.fullName || formMasterSalesName.trim(),
      salesUserId: selectedUser?.id || formSalesUserId,
      salesWhatsapp: selectedUser?.phone || '0813-4455-6677',
      validationStatus: formStatus,
      validatedBy: validatorName,
      validatedAt: new Date().toISOString(),
      marketingNotes: formNotes.trim(),
      lineItems: validLines
    };

    const next = editingId
      ? records.map(r => (r.id === editingId ? { ...r, ...payload } : r))
      : [payload, ...records];

    setRecords(next);
    await persistToMysql([payload], uniformDate, 'merge', '/api/invoice-validations');
    setSelectedDeliveryDate(uniformDate);
    await loadInvoiceValidationsFromMysql(uniformDate);
    setIsFormModalOpen(false);
    showToast(`Faktur ${payload.noInvoice} berhasil disimpan.`);
  };

  // Build WhatsApp message for single invoice
  const openWaModalForInvoice = (item: MarketingInvoiceValidationItem) => {
    const resolved = resolveSalesInfo(item);
    const readableDate = formatReadableDate(item.deliveryTomorrowDate);
    const lines = (item.lineItems || [])
      .filter(li => (Number(li.totalHarga) || 0) > 0)
      .map(
        (li, i) =>
          `  ${i + 1}. ${li.keteranganBarang} — ${li.ktsFaktur} ${li.satuan} x Rp ${formatRupiahNumber(li.hargaSatuan)}${
            li.nominalDiskon > 0
              ? ` (Disc${li.persenDiskon ? ` ${li.persenDiskon}%` : ''}: Rp ${formatRupiahNumber(li.nominalDiskon)})`
              : ''
          } = *Rp ${formatRupiahNumber(li.totalHarga)}*`
      );

    const msg =
      `Halo *${resolved.userFullName}* (${resolved.masterSalesName}),\n` +
      `Berikut konfirmasi *Validasi Faktur Pengiriman (${readableDate})* dari Tim Marketing:\n\n` +
      `• *Nama Sales*: ${resolved.masterSalesName}\n` +
      `• *Nama Pelanggan*: ${item.customerName}\n` +
      `• *No. Faktur*: ${item.noInvoice}\n` +
      `• *Rincian Barang*:\n${lines.join('\n')}\n` +
      `• *Total Harga Faktur*: *Rp ${formatRupiahNumber(item.nominalTagihan)}*\n` +
      `• *Status Validasi*: *${normalizeValidationStatus(item.validationStatus)}*\n\n` +
      `Mohon konfirmasi ke pelanggan agar penerimaan barang berjalan lancar. Terima kasih.`;

    setWaModalData({
      title: `Kirim Validasi WA Sales — ${item.noInvoice}`,
      salesName: resolved.userFullName,
      masterSalesNames: resolved.pairedMasterNames.join(' / '),
      salesWhatsapp: resolved.userPhone,
      messageText: msg,
      targetIds: [item.id]
    });
  };

  // Build Batch WhatsApp message for an eligible Marketing Sales user in the active branch
  const openBatchWaModalForSales = (targetUserFilter?: string) => {
    if (!canManageInvoices) return;
    const firstResolved = filteredRecords[0] ? resolveSalesInfo(filteredRecords[0]) : null;
    const requestedId = isPersonalSalesMode
      ? currentUser.id
      : targetUserFilter && targetUserFilter !== 'ALL'
      ? targetUserFilter
      : firstResolved?.userId;

    const chosenUser = isPersonalSalesMode
      ? currentUser
      : (requestedId ? validationUsers.find(u => u.id === requestedId) : undefined) ||
        validationUsers[0];

    if (!chosenUser) {
      showToast(
        `Belum ada akun Sales Marketing yang memiliki akses di cabang ${activeBranchName}. Atur hak akses cabang & modul Marketing di Manajemen User.`
      );
      return;
    }

    const salesItems = filteredRecords.filter(r =>
      doesInvoiceBelongToUser(r, chosenUser, salesMappings, allUsers)
    );

    const targetList = salesItems;
    const sampleResolved = targetList[0] ? resolveSalesInfo(targetList[0]) : null;
    const mapEntry = salesMappings.find(m => m.userId === chosenUser.id);
    const pairedMasters =
      sampleResolved?.pairedMasterNames.join(' & ') ||
      [mapEntry?.masterSalesName1, mapEntry?.masterSalesName2].filter(Boolean).join(' & ') ||
      chosenUser.fullName;

    const salesFullName = chosenUser.fullName;
    const salesPhone = chosenUser.phone || mapEntry?.userPhone || '';
    const readableDate = formatReadableDate(selectedDeliveryDate || tomorrowIso);

    const lines = targetList.map((it, idx) => {
      const itemCount = Array.isArray(it.lineItems) ? it.lineItems.length : 1;
      return `${idx + 1}. *${it.customerName}* [${it.masterSalesName}] — Faktur: *${it.noInvoice}* (${itemCount} item) | Total: *Rp ${formatRupiahNumber(it.nominalTagihan) || '0'}* | *${normalizeValidationStatus(it.validationStatus)}*`;
    });

    const grandTotal = targetList.reduce((acc, it) => acc + (Number(it.nominalTagihan) || 0), 0);
    const grandTotalText = grandTotal > 0 ? formatRupiahNumber(grandTotal) : '0';

    const msg =
      `Halo *${salesFullName}* (Master Sales: *${pairedMasters}*),\n` +
      `Berikut *Rekap Validasi Faktur Pengiriman (${readableDate})*:\n\n` +
      (lines.length > 0 ? lines.join('\n') : 'Belum ada daftar faktur.') +
      `\n\nTotal Rekap: *${targetList.length} Faktur* (*Rp ${grandTotalText}*).\n` +
      `Mohon koordinasi dengan toko terkait jadwal pengiriman. Terima kasih.`;

    setWaModalData({
      title: `Rekap WA Sales — ${salesFullName}`,
      salesUserId: chosenUser.id,
      salesName: salesFullName,
      masterSalesNames: pairedMasters,
      salesWhatsapp: salesPhone,
      messageText: msg,
      targetIds: targetList.map(i => i.id)
    });
  };

  const handleConfirmSendWa = async () => {
    if (!waModalData) return;
    const cleanPhone = normalizeWaPhone(waModalData.salesWhatsapp);
    const encoded = encodeURIComponent(waModalData.messageText);
    const waUrl = `https://wa.me/${cleanPhone}?text=${encoded}`;

    const nowIso = new Date().toISOString();
    const idSet = new Set(waModalData.targetIds);
    const next = records.map(r =>
      idSet.has(r.id)
        ? {
            ...r,
            salesWhatsapp: waModalData.salesWhatsapp,
            waNotifiedAt: nowIso
          }
        : r
    );
    setRecords(next);

    if (waModalData.targetIds.length > 0) {
      setIsSyncingMysql(true);
      try {
        await Promise.all(
          waModalData.targetIds.map(id =>
            fetchJsonWithTimeout(
              `/api/invoice-validations/${encodeURIComponent(id)}/status`,
              {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  salesWhatsapp: waModalData.salesWhatsapp,
                  waNotifiedAt: nowIso
                })
              },
              8000
            )
          )
        );
      } catch (err: any) {
        setDbErrorMessage(err?.message || 'Gagal mencatat riwayat notifikasi WA, silakan coba lagi.');
      } finally {
        setIsSyncingMysql(false);
      }
    }

    const a = document.createElement('a');
    a.href = waUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);

    setWaModalData(null);
    showToast(`Validasi faktur diteruskan ke WhatsApp ${waModalData.salesName} (${waModalData.salesWhatsapp}).`);
  };

  const masterSalesOptionsForSelectedUser = useMemo(() => {
    const m = salesMappings.find(x => x.userId === formSalesUserId);
    const opts = new Set<string>();
    if (m) {
      if (m.masterSalesName1) opts.add(m.masterSalesName1);
      if (m.masterSalesName2) opts.add(m.masterSalesName2);
    }
    salesMappings.forEach(sm => {
      if (sm.masterSalesName1) opts.add(sm.masterSalesName1);
      if (sm.masterSalesName2) opts.add(sm.masterSalesName2);
    });
    return Array.from(opts);
  }, [salesMappings, formSalesUserId]);

  const READABLE_EXCEL_COLUMNS = [
    {
      no: '01',
      name: 'Nama Penjual',
      desc: 'Nama Penjual pada faktur (forward-fill otomatis & terhubung ke Mapping Nama Sales).'
    },
    {
      no: '02',
      name: 'Nama Pelanggan',
      desc: 'Nama Toko / Pelanggan tujuan pengiriman (forward-fill otomatis).'
    },
    {
      no: '03',
      name: 'No Faktur',
      desc: 'Nomor Faktur Penjualan (forward-fill otomatis; multi-item dikelompokkan per faktur).'
    },
    {
      no: '04',
      name: 'Keterangan Barang',
      desc: 'Nama lengkap dan spesifikasi kemasan barang.'
    },
    {
      no: '05',
      name: 'Kts. Faktur',
      desc: 'Kuantitas / jumlah barang pada baris faktur.'
    },
    {
      no: '06',
      name: 'sat',
      desc: 'Satuan kemasan (PAK, CRT, KG, ZAK, DZN, BAL, SET, PCS, SLP).'
    },
    {
      no: '07',
      name: 'Harga',
      desc: 'Harga satuan barang dalam Rupiah.'
    },
    {
      no: '08',
      name: '%',
      desc: 'Persentase diskon item barang (opsional).'
    },
    {
      no: '09',
      name: 'Total Harga',
      desc: 'Total nilai item barang pada baris faktur.'
    },
    {
      no: '10',
      name: 'KET',
      desc: 'Keterangan area pengiriman / catatan khusus faktur (menggantikan kolom diskon Rp).'
    }
  ];

  if (viewMode === 'upload_excel' && canManageInvoices) {
    const totalPreviewLines = uploadPreviewInvoices.reduce(
      (acc, inv) => acc + (inv.lineItems?.length || 0),
      0
    );
    const totalPreviewNominal = uploadPreviewInvoices.reduce(
      (acc, inv) => acc + (Number(inv.nominalTagihan) || 0),
      0
    );

    const previewPerSales = (() => {
      const grouped = new Map<
        string,
        {
          key: string;
          userFullName: string;
          masterNames: Set<string>;
          invoiceCount: number;
          lineCount: number;
          totalNominal: number;
          isCurrentUser: boolean;
        }
      >();
      uploadPreviewInvoices.forEach(inv => {
        const res = resolveSalesInfo(inv);
        const key = res.userId || res.userFullName;
        const isCurrent = doesInvoiceBelongToUser(inv, currentUser, salesMappings, allUsers);
        const existing = grouped.get(key);
        if (existing) {
          existing.invoiceCount += 1;
          existing.lineCount += inv.lineItems?.length || 0;
          existing.totalNominal += Number(inv.nominalTagihan) || 0;
          existing.masterNames.add(res.masterSalesName);
          if (isCurrent) existing.isCurrentUser = true;
        } else {
          grouped.set(key, {
            key,
            userFullName: res.userFullName,
            masterNames: new Set([res.masterSalesName]),
            invoiceCount: 1,
            lineCount: inv.lineItems?.length || 0,
            totalNominal: Number(inv.nominalTagihan) || 0,
            isCurrentUser: isCurrent
          });
        }
      });
      return Array.from(grouped.values()).sort((a, b) => a.userFullName.localeCompare(b.userFullName));
    })();

    const formattedTargetDate = formatReadableDate(uploadTargetDate || todayIso);

    return (
      <div className="space-y-4 w-full max-w-full bg-slate-50 p-1 sm:p-2 rounded-xl">
        {toastMessage && (
          <div className="fixed bottom-5 right-5 z-50 bg-blue-600 text-white px-4 py-2.5 rounded-xl border border-blue-700 text-xs font-semibold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{toastMessage}</span>
          </div>
        )}

        <input
          ref={excelInputRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          onChange={handleExcelFileSelected}
          className="hidden"
        />

        {/* Top Bar Halaman Upload Excel (Flat / Modern Clean Design) */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
                Upload Excel — Validasi Faktur &amp; Rincian Barang
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Unggah file Excel 10 kolom dari seluruh Sales — tentukan Tanggal Faktur serta mode Gabungkan Data atau Timpa Data sebelum menyimpan data.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setConfirmReplacePending(false);
              setViewMode('table');
            }}
            className="px-3.5 py-2 rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold flex items-center gap-2 transition cursor-pointer self-start sm:self-auto whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Kembali ke Validasi Faktur</span>
          </button>
        </div>

        {/* Informasi Kolom Terbaca */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Struktur 10 Kolom Excel Terbaca Otomatis
              </h2>
              <p className="text-xs text-slate-500">
                Mendukung format Accounting (sel Rp terpisah) dan forward-fill otomatis Nama Penjual, Nama Pelanggan, serta No Faktur.
              </p>
            </div>
            {onNavigateTab && (
              <button
                type="button"
                onClick={() => onNavigateTab('marketing_sales_mapping')}
                className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 text-blue-600 border border-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer self-start sm:self-auto whitespace-nowrap shrink-0"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>Kelola Mapping Nama Sales</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {READABLE_EXCEL_COLUMNS.map(col => (
              <div
                key={col.no}
                className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex flex-col justify-between gap-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900">{col.name}</span>
                  <span className="text-[11px] font-mono text-slate-500">#{col.no}</span>
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed">{col.desc}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Error Banner Koneksi */}
        {dbErrorMessage && (
          <div className="bg-rose-50 border border-rose-200 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-rose-700">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{dbErrorMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setDbErrorMessage(null)}
              className="px-3 py-1 rounded-lg bg-white border border-rose-200 text-rose-700 text-xs font-semibold cursor-pointer self-start sm:self-auto"
            >
              Tutup
            </button>
          </div>
        )}

        {/* Kontrol Tanggal Faktur, Mode Unggah (Gabungkan vs Timpa), Dropzone & Pratinjau */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Pemilih Tanggal Faktur (Tanggal Kirim) */}
            <div className="lg:col-span-4 p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <label
                htmlFor="upload-invoice-delivery-date"
                className="block text-xs font-bold text-slate-900"
              >
                Tanggal Faktur (Tanggal Kirim)
              </label>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Calendar className="w-4 h-4 text-blue-600 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="upload-invoice-delivery-date"
                    type="date"
                    value={uploadTargetDate}
                    onChange={e => {
                      const nextDate = normalizeIsoDate(e.target.value) || todayIso;
                      setUploadTargetDate(nextDate);
                      setConfirmReplacePending(false);
                    }}
                    className="w-full pl-9 pr-3 py-2 rounded-lg bg-white border border-slate-200 text-xs font-mono font-semibold text-slate-900 focus:outline-none focus:border-blue-600 cursor-pointer"
                  />
                </div>
              </div>
              <div className="text-[11px] text-slate-600 font-medium">
                Target tersimpan: <span className="font-semibold text-slate-900">{formattedTargetDate}</span>
                <span className="text-slate-400"> · </span>
                <span>Berlaku seragam sebagai Tanggal Faktur &amp; Tanggal Kirim</span>
              </div>
            </div>

            {/* Pilihan Mode Unggah: Gabungkan Data vs Timpa Data */}
            <div className="lg:col-span-8 p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900">
                  Mode Penyimpanan Data Faktur
                </span>
                <span className="text-[11px] font-medium text-slate-500">
                  Berlaku khusus pada tanggal {formattedTargetDate}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setUploadImportMode('merge');
                    setConfirmReplacePending(false);
                  }}
                  className={`text-left p-3.5 rounded-lg border transition cursor-pointer space-y-1 ${
                    uploadImportMode === 'merge'
                      ? 'bg-white border-blue-600 ring-1 ring-blue-600'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-xs font-bold ${
                        uploadImportMode === 'merge' ? 'text-blue-600' : 'text-slate-900'
                      }`}
                    >
                      Gabungkan Data (Default)
                    </span>
                    <span
                      className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                        uploadImportMode === 'merge'
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-300 bg-white'
                      }`}
                    >
                      {uploadImportMode === 'merge' && <Check className="w-2.5 h-2.5" />}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Menambahkan faktur baru ke tanggal dipilih tanpa menghapus data lama. Jika No. Faktur sudah ada, itemnya diperbarui tanpa duplikasi.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setUploadImportMode('replace');
                    setConfirmReplacePending(false);
                  }}
                  className={`text-left p-3.5 rounded-lg border transition cursor-pointer space-y-1 ${
                    uploadImportMode === 'replace'
                      ? 'bg-white border-rose-600 ring-1 ring-rose-600'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-xs font-bold ${
                        uploadImportMode === 'replace' ? 'text-rose-600' : 'text-slate-900'
                      }`}
                    >
                      Timpa Data (Replace)
                    </span>
                    <span
                      className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                        uploadImportMode === 'replace'
                          ? 'border-rose-600 bg-rose-600 text-white'
                          : 'border-slate-300 bg-white'
                      }`}
                    >
                      {uploadImportMode === 'replace' && <Check className="w-2.5 h-2.5" />}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Menghapus seluruh data faktur lama pada tanggal {formattedTargetDate}, lalu menggantinya dengan isi file Excel ini.
                  </p>
                </button>
              </div>
            </div>
          </div>

          {/* Zona Pilih File Excel */}
          <div
            onClick={() => excelInputRef.current?.click()}
            className="border-2 border-dashed border-slate-300 hover:border-blue-600 bg-slate-50 rounded-xl p-7 text-center transition cursor-pointer space-y-2"
          >
            <div className="w-11 h-11 rounded-xl bg-white border border-slate-200 text-blue-600 flex items-center justify-center mx-auto">
              <Upload className="w-5 h-5" />
            </div>
            <div className="text-sm font-bold text-slate-900">
              {uploadFileName ? `File Terpilih: ${uploadFileName}` : 'Klik untuk Memilih File Excel Validasi Faktur'}
            </div>
            <p className="text-xs text-slate-500">
              Mendukung .xlsx, .xls, dan .csv sesuai 10 kolom standar di atas
            </p>
          </div>

          {/* Pratinjau Hasil Pembacaan Excel */}
          {uploadPreviewInvoices.length > 0 && (
            <div className="space-y-4 pt-2 border-t border-slate-200">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 p-4 rounded-xl bg-slate-50 border border-slate-200">
                <div className="space-y-1">
                  <div className="text-xs font-bold text-slate-900">
                    Pratinjau Hasil Pembacaan Excel Siap Disimpan
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600">
                    <span>
                      Tanggal Faktur: <strong className="text-slate-900">{formattedTargetDate}</strong>
                    </span>
                    <span aria-hidden="true">&middot;</span>
                    <span>
                      Mode:{' '}
                      <strong className={uploadImportMode === 'replace' ? 'text-rose-600' : 'text-blue-600'}>
                        {uploadImportMode === 'replace' ? 'Timpa Data (Replace)' : 'Gabungkan Data (Merge)'}
                      </strong>
                    </span>
                    <span aria-hidden="true">&middot;</span>
                    <span className="tabular-nums">
                      <strong>{uploadPreviewInvoices.length} Faktur</strong> ({totalPreviewLines} Item)
                    </span>
                    <span aria-hidden="true">&middot;</span>
                    <span className="font-mono tabular-nums font-bold text-slate-900">
                      Rp {formatRupiahNumber(totalPreviewNominal)}
                    </span>
                    {uploadSkippedEmptyRows > 0 && (
                      <>
                        <span aria-hidden="true">&middot;</span>
                        <span className="text-slate-500">
                          {uploadSkippedEmptyRows} baris nominal kosong dilewati
                        </span>
                      </>
                    )}
                  </div>
                </div>

                {!confirmReplacePending && (
                  <button
                    type="button"
                    disabled={isSyncingMysql}
                    onClick={handleConfirmSaveUploadedExcel}
                    className={`px-4 py-2.5 rounded-lg text-white text-xs font-semibold flex items-center gap-2 transition cursor-pointer shrink-0 whitespace-nowrap disabled:opacity-60 ${
                      uploadImportMode === 'replace'
                        ? 'bg-rose-600 hover:bg-rose-700'
                        : 'bg-blue-600 hover:bg-blue-700'
                    }`}
                  >
                    {isSyncingMysql ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4" />
                    )}
                    <span>
                      {isSyncingMysql
                        ? 'Menyimpan Data...'
                        : `Simpan Data Faktur (${uploadPreviewInvoices.length} Faktur)`}
                    </span>
                  </button>
                )}
              </div>

              {/* Konfirmasi Peringatan Singkat sebelum Timpa Data */}
              {confirmReplacePending && uploadImportMode === 'replace' && (
                <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5 text-xs text-rose-800">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-bold text-rose-900">
                        Konfirmasi Timpa Data pada {formattedTargetDate}
                      </div>
                      <p className="text-[11px] text-rose-700 mt-0.5">
                        Seluruh faktur lama untuk tanggal {formattedTargetDate} akan dihapus dan diganti dengan {uploadPreviewInvoices.length} faktur baru dari file ini.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isSyncingMysql}
                      onClick={() => setConfirmReplacePending(false)}
                      className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      disabled={isSyncingMysql}
                      onClick={() => void executeSaveUploadedExcelToMysql()}
                      className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {isSyncingMysql && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>Ya, Hapus &amp; Timpa Data</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Distribusi Per Akun Sales */}
              {previewPerSales.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-slate-700">
                    Ringkasan Per Penjual / Akun Sales ({previewPerSales.length})
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                    {previewPerSales.map(group => (
                      <div
                        key={group.key}
                        className="p-3 rounded-lg bg-white border border-slate-200 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900 truncate">
                            {group.userFullName}
                          </span>
                          <span className="text-[11px] font-mono font-semibold text-blue-600 shrink-0 tabular-nums">
                            {group.invoiceCount} Faktur
                          </span>
                        </div>
                        <div className="text-[11px] font-mono tabular-nums font-semibold text-slate-700">
                          Rp {formatRupiahNumber(group.totalNominal)}{' '}
                          <span className="font-sans font-normal text-slate-400">
                            &middot; {group.lineCount} item
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="border border-slate-200 rounded-xl overflow-hidden max-h-80 overflow-y-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-600 sticky top-0">
                    <tr className="h-9">
                      <th className="px-3">Nama Penjual</th>
                      <th className="px-3">Nama Pelanggan</th>
                      <th className="px-3">No Faktur</th>
                      <th className="px-3 text-center">Tanggal Faktur</th>
                      <th className="px-3 text-center">Jumlah Item</th>
                      <th className="px-3 text-right">Total Nilai Faktur</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {uploadPreviewInvoices.map(inv => {
                      const res = resolveSalesInfo(inv);
                      return (
                        <tr key={inv.id} className="h-10 hover:bg-slate-50">
                          <td className="px-3 font-semibold text-slate-900">
                            {res.masterSalesName}
                          </td>
                          <td className="px-3 font-semibold text-slate-800">{inv.customerName}</td>
                          <td className="px-3 font-mono font-semibold text-blue-600">{inv.noInvoice}</td>
                          <td className="px-3 text-center font-mono text-slate-600 tabular-nums">
                            {formattedTargetDate}
                          </td>
                          <td className="px-3 text-center font-mono tabular-nums font-semibold">
                            {inv.lineItems?.length || 1} Item
                          </td>
                          <td className="px-3 text-right font-mono tabular-nums font-bold text-slate-900">
                            Rp {formatRupiahNumber(inv.nominalTagihan)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ==========================================================================
  // RENDER UTAMA: TABEL VALIDASI FAKTUR & RINCIAN BARANG PENGIRIMAN
  // ==========================================================================
  return (
    <div className="space-y-4 w-full max-w-full overflow-x-hidden bg-slate-50 p-2 sm:p-4 rounded-xl">
      {toastMessage && (
        <div className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-5 sm:bottom-5 z-50 bg-blue-600 text-white px-4 py-2.5 rounded-xl border border-blue-700 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span className="min-w-0">{toastMessage}</span>
        </div>
      )}

      {/* Top Header & KPI Strip (Flat / Modern Clean Design) */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
        <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <ClipboardCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-base sm:text-xl font-bold text-slate-900 tracking-tight">
                  Validasi Faktur &amp; Rincian Barang Pengiriman
                </h1>
                {isSyncingMysql && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>Menyimpan data...</span>
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {isPersonalSalesMode
                  ? `Menampilkan khusus faktur milik akun ${currentUser.fullName} (Master: ${currentUserMasterLabel}).`
                  : 'Rekapitulasi validasi faktur penjualan — tersinkronisasi antara Tanggal Faktur & Tanggal Kirim.'}
              </p>
            </div>
          </div>

          {canManageInvoices && (
            <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={isSyncingMysql || pendingFilteredInvoices.length === 0}
                onClick={() => setConfirmValidateAllOpen(true)}
                className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-100 disabled:text-slate-400 disabled:border disabled:border-slate-200 text-white text-xs font-semibold transition cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                title={
                  pendingFilteredInvoices.length > 0
                    ? `Validasi otomatis ${pendingFilteredInvoices.length} faktur berstatus Menunggu Validasi`
                    : 'Tidak ada faktur Menunggu Validasi pada tampilan aktif'
                }
              >
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Validasi Semua
                  {pendingFilteredInvoices.length > 0 ? ` (${pendingFilteredInvoices.length})` : ''}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setConfirmReplacePending(false);
                  setViewMode('upload_excel');
                }}
                className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-white hover:bg-slate-50 text-slate-800 border border-slate-200 text-xs font-semibold transition cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span>Upload Excel</span>
              </button>

              <button
                type="button"
                onClick={() => openBatchWaModalForSales(selectedSalesUserFilter)}
                className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-white hover:bg-slate-50 text-slate-800 border border-slate-200 text-xs font-semibold transition cursor-pointer whitespace-nowrap"
              >
                <MessageSquare className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>Rekap WA Sales</span>
              </button>

              <button
                type="button"
                onClick={openAddModal}
                className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>Tambah Faktur</span>
              </button>
            </div>
          )}
        </div>

        {/* 3 Summary Metrics (Flat White Cards) */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-4 pt-4 border-t border-slate-200">
          <div className="p-3.5 rounded-xl bg-white border border-slate-200">
            <span className="text-[11px] font-semibold text-slate-500 block">
              Total Faktur &amp; Baris Barang
            </span>
            <div className="text-lg font-bold text-slate-900 mt-0.5 font-mono tabular-nums">
              {stats.totalInvoices} Faktur{' '}
              <span className="text-xs font-normal text-slate-500">&middot; {stats.totalItems} Item</span>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-white border border-slate-200">
            <span className="text-[11px] font-semibold text-slate-500 block">
              Tervalidasi Siap Kirim
            </span>
            <div className="text-lg font-bold text-emerald-700 mt-0.5 font-mono tabular-nums">
              {stats.validated} Faktur
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-white border border-slate-200">
            <span className="text-[11px] font-semibold text-slate-500 block">
              Menunggu Validasi &amp; Revisi
            </span>
            <div className="text-lg font-bold text-amber-700 mt-0.5 font-mono tabular-nums">
              {stats.pending} Menunggu{' '}
              <span className="text-xs font-normal text-rose-600">&middot; {stats.revision} Revisi</span>
            </div>
          </div>
        </div>
      </div>

      {/* Filter Bar (100% Responsif Mobile tanpa Geser Kanan-Kiri) */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5 sm:gap-3">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Cari penjual, pelanggan, no faktur, atau barang..."
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs font-medium text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-600 focus:bg-white"
            />
          </div>

          <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2 shrink-0">
            <ModernCalendarPopover
              value={selectedDeliveryDate}
              onChange={iso => setSelectedDeliveryDate(normalizeIsoDate(iso))}
              labelPrefix="Tanggal Faktur:"
              allowEmpty
              emptyLabel="Semua Tanggal"
            />

            {isPersonalSalesMode ? (
              <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs">
                <Users className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span className="font-semibold text-slate-800 truncate">{currentUser.fullName}</span>
              </div>
            ) : (
              <ModernValidationDropdown
                value={selectedSalesUserFilter}
                onChange={val => setSelectedSalesUserFilter(val)}
                icon={<Users className="w-3.5 h-3.5" />}
                searchable
                searchPlaceholder="Cari nama sales atau admin..."
                minWidthClass="w-full sm:w-auto sm:min-w-[210px]"
                options={[
                  {
                    value: 'ALL',
                    label: 'Semua Sales',
                    badge: `${
                      accountScopedRecords.filter(
                        r => !selectedDeliveryDate || normalizeIsoDate(r.deliveryTomorrowDate) === selectedDeliveryDate
                      ).length
                    } Faktur`,
                    badgeTone: 'slate'
                  },
                  ...validationUsers.map(u => {
                    const summary = salesAccountSummary.get(u.id) || salesAccountSummary.get(u.fullName);
                    return {
                      value: u.id,
                      label: u.fullName,
                      badge: summary ? `${summary.count} Faktur` : undefined,
                      badgeTone: summary ? ('blue' as const) : ('slate' as const)
                    };
                  }),
                  ...ADMIN_SALES_OPTIONS.map(adm => {
                    const summary = salesAccountSummary.get(adm.id);
                    return {
                      value: adm.id,
                      label: adm.label,
                      badge: summary ? `${summary.count} Faktur` : undefined,
                      badgeTone: summary ? ('blue' as const) : ('slate' as const)
                    };
                  })
                ]}
              />
            )}

            <ModernValidationDropdown
              value={selectedStatusFilter}
              onChange={val => setSelectedStatusFilter(val)}
              align="right"
              minWidthClass="w-full sm:w-auto sm:min-w-[190px]"
              options={[
                {
                  value: 'ALL',
                  label: 'Semua Status Validasi',
                  badge: 'SEMUA',
                  badgeTone: 'slate'
                },
                {
                  value: 'Menunggu Validasi',
                  label: 'Menunggu Validasi',
                  badge: `${stats.pending}`,
                  badgeTone: 'amber'
                },
                {
                  value: 'Tervalidasi Siap Kirim',
                  label: 'Tervalidasi Siap Kirim',
                  badge: `${stats.validated}`,
                  badgeTone: 'emerald'
                },
                {
                  value: 'Revisi',
                  label: 'Revisi',
                  badge: `${stats.revision}`,
                  badgeTone: 'rose'
                }
              ]}
            />
          </div>
        </div>
      </div>

      {dbErrorMessage && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-rose-700">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>Gagal memuat data: {dbErrorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadInvoiceValidationsFromMysql()}
            className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer self-start sm:self-auto"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {/* Bilah Kontrol Hapus Khusus Super Admin */}
      {isSuperAdmin && !isLoadingMysql && records.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            {filteredRecords.length > 0 && (
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={allFilteredSelected}
                  onChange={toggleSelectAllFiltered}
                  className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600 cursor-pointer"
                />
                <span>
                  Pilih Semua ({filteredRecords.length} Faktur)
                </span>
              </label>
            )}
            {selectedInvoiceIds.length > 0 && (
              <span className="text-xs font-medium text-slate-500 tabular-nums">
                &middot; {selectedInvoiceIds.length} faktur dipilih
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {selectedInvoiceIds.length > 0 && (
              <button
                type="button"
                disabled={isSyncingMysql}
                onClick={() =>
                  setDeleteConfirmState({
                    mode: 'bulk',
                    ids: selectedInvoiceIds
                  })
                }
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold transition cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Hapus Terpilih ({selectedInvoiceIds.length} Faktur)</span>
              </button>
            )}

            <button
              type="button"
              disabled={isSyncingMysql}
              onClick={() =>
                setDeleteConfirmState({
                  mode: 'all',
                  deleteAllScope: selectedDeliveryDate ? 'filtered_date' : 'entire_table'
                })
              }
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-50 text-rose-600 border border-rose-200 hover:bg-rose-600 hover:text-white text-xs font-semibold transition cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Hapus Semua Faktur</span>
            </button>
          </div>
        </div>
      )}

      {/* Konten Utama: Kartu Faktur Responsif Standar */}
      <div className="w-full">
        {isLoadingMysql ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs font-medium text-slate-500 flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
            <span>Memuat data Validasi Faktur...</span>
          </div>
        ) : filteredRecords.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
            <div className="max-w-md mx-auto space-y-2">
              <div className="text-sm font-bold text-slate-800">
                {isPersonalSalesMode
                  ? `Belum Ada Faktur untuk Akun ${currentUser.fullName}`
                  : selectedDeliveryDate
                  ? `Tidak Ada Faktur pada Tanggal ${formatReadableDate(selectedDeliveryDate)}`
                  : 'Belum Ada Data Validasi Faktur'}
              </div>
              <p className="text-xs text-slate-500">
                {isPersonalSalesMode
                  ? 'Akun Anda hanya menampilkan faktur milik penjual yang terhubung di Mapping Nama Sales.'
                  : canManageInvoices
                  ? 'Silakan unggah file Excel 10 kolom melalui tombol Upload Excel atau klik Tambah Faktur.'
                  : 'Belum ada data faktur yang tersedia untuk ditampilkan.'}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                {selectedDeliveryDate && (
                  <button
                    type="button"
                    onClick={() => setSelectedDeliveryDate('')}
                    className="px-3.5 py-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                  >
                    Tampilkan Semua Tanggal
                  </button>
                )}
                {canManageInvoices && (
                  <>
                    <button
                      type="button"
                      onClick={() => setViewMode('upload_excel')}
                      className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      Buka Halaman Upload Excel
                    </button>
                    <button
                      type="button"
                      onClick={openAddModal}
                      className="px-3.5 py-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                    >
                      Tambah Faktur Manual
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3 w-full">
            {filteredRecords.map(invoice => {
              const resolvedSales = resolveSalesInfo(invoice);
              const normStatus = normalizeValidationStatus(invoice.validationStatus);
              const isChecked = isSuperAdmin && selectedIdSet.has(invoice.id);

              const ketTag =
                (invoice.areaName && invoice.areaName !== 'BANYUWANGI' ? invoice.areaName : '') ||
                (invoice.marketingNotes && !invoice.marketingNotes.startsWith('Diimpor dari')
                  ? invoice.marketingNotes
                  : invoice.areaName || 'UMUM');

              const validLines: InvoiceLineItem[] = (
                Array.isArray(invoice.lineItems) && invoice.lineItems.length > 0
                  ? invoice.lineItems
                  : [
                      {
                        id: `${invoice.id}-LI-0`,
                        keteranganBarang: invoice.itemSummary || 'BARANG KEMASAN',
                        ktsFaktur: 1,
                        satuan: 'CRT',
                        hargaSatuan: invoice.nominalTagihan || 0,
                        persenDiskon: '',
                        nominalDiskon: 0,
                        totalHarga: invoice.nominalTagihan || 0
                      }
                    ]
              ).filter(li => (Number(li.totalHarga) || 0) > 0 || (Number(li.hargaSatuan) || 0) > 0);

              const dateDisplay = formatReadableDate(invoice.deliveryTomorrowDate || invoice.invoiceDate);
              const ketClean = (ketTag || '').trim();
              const sellerClean = (resolvedSales.masterSalesName || '').trim();
              const metaParts = [
                sellerClean ? { text: sellerClean, className: 'font-semibold text-slate-700' } : null,
                ketClean ? { text: ketClean, className: 'uppercase text-slate-500' } : null,
                dateDisplay ? { text: dateDisplay, className: 'font-mono tabular-nums text-slate-500' } : null
              ].filter(Boolean) as Array<{ text: string; className: string }>;

              return (
                <div
                  key={invoice.id}
                  className={`bg-white border rounded-xl overflow-hidden transition-colors ${
                    isChecked ? 'border-blue-600' : 'border-slate-200'
                  }`}
                >
                  {/* 1. Header Kartu 3 Baris (Badge + Status, Nama Pelanggan Utuh, Metadata Ringkas) */}
                  <div className="px-3.5 sm:px-4 py-3 bg-white border-b border-slate-200 space-y-1.5">
                    {/* Baris 1: Checkbox + Badge No Faktur (kiri) & Status Interaktif (kanan) */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {isSuperAdmin && (
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleSelectInvoice(invoice.id)}
                            aria-label={`Pilih faktur ${invoice.noInvoice}`}
                            className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600 cursor-pointer shrink-0"
                          />
                        )}
                        <span className="px-2.5 py-0.5 rounded-md bg-blue-600 text-white font-mono text-[11px] font-bold tracking-tight shrink-0">
                          {invoice.noInvoice}
                        </span>
                      </div>

                      <RowStatusDropdown
                        value={normStatus}
                        onChange={nextStatus => void handleQuickStatusUpdate(invoice.id, nextStatus)}
                      />
                    </div>

                    {/* Baris 2: Nama Pelanggan Tampil Utuh Tanpa Truncate */}
                    <h3 className="text-base font-bold text-slate-900 leading-snug uppercase break-words">
                      {invoice.customerName}
                    </h3>

                    {/* Baris 3: Metadata Ringkas tanpa tanda titik gantung */}
                    {metaParts.length > 0 && (
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-500">
                        {metaParts.map((part, pIdx) => (
                          <React.Fragment key={`${invoice.id}-meta-${pIdx}`}>
                            {pIdx > 0 && <span aria-hidden="true">&bull;</span>}
                            <span className={part.className}>{part.text}</span>
                          </React.Fragment>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 2A. Daftar Item Barang — Mobile Ringkas Tanpa Nomor Urut (Zero Horizontal Scroll) */}
                  <div className="md:hidden divide-y divide-slate-100 px-3.5">
                    {validLines.map((li, idx) => {
                      const discountNum = li.persenDiskon !== '' ? Number(li.persenDiskon) : 0;
                      const hasDiscount = Number.isFinite(discountNum) && discountNum > 0;
                      const unitNum = Number(li.hargaSatuan) || 0;
                      const totalNum = Number(li.totalHarga) || 0;
                      const isFreeDiscount =
                        discountNum >= 100 || (totalNum === 0 && unitNum > 0 && hasDiscount);

                      const unitPriceText = unitNum > 0 ? `Rp ${formatRupiahNumber(unitNum)}` : 'Rp 0';
                      const lineTotalText = isFreeDiscount
                        ? 'Gratis / Rp 0'
                        : `Rp ${formatRupiahNumber(totalNum) || '0'}`;

                      return (
                        <div key={li.id || idx} className="py-2.5 space-y-1">
                          <div className="text-xs font-semibold text-slate-800 leading-snug break-words">
                            {li.keteranganBarang}
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <div className="flex flex-wrap items-center gap-1.5 text-slate-500 font-mono tabular-nums min-w-0">
                              <span>
                                {li.ktsFaktur}{' '}
                                <span className="uppercase font-sans font-semibold text-slate-600">
                                  {li.satuan}
                                </span>
                              </span>
                              <span aria-hidden="true">&bull;</span>
                              <span>{unitPriceText}</span>
                              {hasDiscount && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 font-sans text-[10px] font-semibold">
                                  {li.persenDiskon}%
                                </span>
                              )}
                            </div>
                            <span
                              className={`font-mono tabular-nums font-bold text-right shrink-0 ${
                                isFreeDiscount ? 'text-emerald-700' : 'text-slate-900'
                              }`}
                            >
                              {lineTotalText}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* 2B. Daftar Item Barang — Desktop 1 Baris Horizontal Tanpa Nomor Urut & Tanpa Garis Tepi */}
                  <div className="hidden md:block px-3.5 py-2">
                    <table className="w-full text-xs text-left border-collapse border-0">
                      <thead>
                        <tr className="h-8 bg-white border-0 text-[11px] font-semibold text-slate-500">
                          <th className="px-2.5 border-0">Keterangan Barang</th>
                          <th className="w-28 px-2.5 text-center border-0">Kts. Faktur</th>
                          <th className="w-32 px-2.5 text-right border-0">Harga</th>
                          <th className="w-20 px-2 text-center border-0">%</th>
                          <th className="w-36 px-2.5 text-right border-0">Total Harga</th>
                        </tr>
                      </thead>
                      <tbody className="border-0">
                        {validLines.map((li, idx) => {
                          const discountNum = li.persenDiskon !== '' ? Number(li.persenDiskon) : 0;
                          const hasDiscount = Number.isFinite(discountNum) && discountNum > 0;
                          const unitNum = Number(li.hargaSatuan) || 0;
                          const totalNum = Number(li.totalHarga) || 0;
                          const isFreeDiscount =
                            discountNum >= 100 || (totalNum === 0 && unitNum > 0 && hasDiscount);
                          const unitPriceText = unitNum > 0 ? `Rp ${formatRupiahNumber(unitNum)}` : 'Rp 0';
                          const lineTotalText = isFreeDiscount
                            ? 'Gratis / Rp 0'
                            : `Rp ${formatRupiahNumber(totalNum) || '0'}`;

                          return (
                            <tr key={li.id || idx} className="h-9 border-0 hover:bg-slate-50 transition-colors">
                              <td className="px-2.5 font-semibold text-slate-800 border-0">
                                {li.keteranganBarang}
                              </td>
                              <td className="px-2.5 text-center font-mono tabular-nums font-semibold text-slate-900 border-0 whitespace-nowrap">
                                {li.ktsFaktur}{' '}
                                <span className="font-sans font-semibold text-slate-500 uppercase">
                                  {li.satuan}
                                </span>
                              </td>
                              <td className="px-2.5 text-right font-mono tabular-nums text-slate-700 border-0 whitespace-nowrap">
                                {unitPriceText}
                              </td>
                              <td className="px-2 text-center font-mono tabular-nums border-0">
                                {hasDiscount ? (
                                  <span className="inline-block px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 font-sans text-[10px] font-semibold">
                                    {li.persenDiskon}%
                                  </span>
                                ) : (
                                  <span className="text-slate-400">-</span>
                                )}
                              </td>
                              <td
                                className={`px-2.5 text-right font-mono tabular-nums font-bold border-0 whitespace-nowrap ${
                                  isFreeDiscount ? 'text-emerald-700' : 'text-slate-900'
                                }`}
                              >
                                {lineTotalText}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* 3B. Footer Kartu Ringkas */}
                  <div className="px-3.5 sm:px-4 py-2.5 bg-slate-50/70 border-t border-slate-200 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs min-w-0">
                      <span className="font-medium text-slate-500 tabular-nums shrink-0">
                        {validLines.length} Item
                      </span>
                      <span className="text-slate-300" aria-hidden="true">
                        &bull;
                      </span>
                      <span className="font-mono tabular-nums font-bold text-slate-900 text-sm truncate">
                        Rp {formatRupiahNumber(invoice.nominalTagihan)}
                      </span>
                    </div>

                    {(canManageInvoices || isSuperAdmin) && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        {canManageInvoices && (
                          <button
                            type="button"
                            onClick={() => openWaModalForInvoice(invoice)}
                            className="h-8 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
                          >
                            <Send className="w-3.5 h-3.5" />
                            <span>WA Sales</span>
                          </button>
                        )}

                        {isSuperAdmin && (
                          <button
                            type="button"
                            onClick={() =>
                              setDeleteConfirmState({
                                mode: 'single',
                                invoice
                              })
                            }
                            title={`Hapus faktur ${invoice.noInvoice}`}
                            aria-label={`Hapus faktur ${invoice.noInvoice}`}
                            className="h-8 w-8 rounded-lg bg-white hover:bg-rose-50 text-rose-600 border border-slate-200 hover:border-rose-200 inline-flex items-center justify-center transition cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal Tambah Faktur & Rincian Barang */}
      {canManageInvoices && isFormModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Tambah Faktur &amp; Rincian Barang
                </h3>
                <p className="text-xs text-slate-500">
                  Tersimpan otomatis dan terintegrasi dengan Mapping Nama Sales
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsFormModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveForm} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Akun Sales (User Management) *
                  </label>
                  {isPersonalSalesMode ? (
                    <div className="w-full px-3 py-2 rounded-lg bg-blue-50 border border-blue-200 font-semibold text-blue-800 flex items-center justify-between gap-2">
                      <span className="truncate">{currentUser.fullName}</span>
                      <span className="text-[10px] font-mono text-blue-600 shrink-0">
                        {currentUser.phone || 'Akun Pribadi'}
                      </span>
                    </div>
                  ) : (
                    <ModernValidationDropdown
                      value={formSalesUserId}
                      onChange={uid => {
                        setFormSalesUserId(uid);
                        const foundMap = salesMappings.find(m => m.userId === uid);
                        if (foundMap?.masterSalesName1) {
                          setFormMasterSalesName(foundMap.masterSalesName1);
                        } else {
                          const u = allUsers.find(x => x.id === uid);
                          if (u) setFormMasterSalesName(u.fullName.toUpperCase());
                        }
                      }}
                      searchable
                      searchPlaceholder="Cari akun sales..."
                      minWidthClass="w-full"
                      options={validationUsers.map(u => ({
                        value: u.id,
                        label: u.fullName,
                        subLabel: `WA: ${u.phone || '-'}`,
                        badge: u.phone || 'No WA',
                        badgeTone: 'emerald'
                      }))}
                    />
                  )}
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Nama Sales pada Faktur (Master) *
                  </label>
                  <input
                    type="text"
                    required
                    list="master-sales-list"
                    value={formMasterSalesName}
                    onChange={e => setFormMasterSalesName(e.target.value)}
                    placeholder="Contoh: 17. ZAINAL LKT BALI"
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 font-semibold text-slate-900 uppercase focus:outline-none focus:border-blue-600 focus:bg-white"
                  />
                  <datalist id="master-sales-list">
                    {masterSalesOptionsForSelectedUser.map(opt => (
                      <option key={opt} value={opt} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Kalender Tanggal Kirim *
                  </label>
                  <ModernCalendarPopover
                    value={formDeliveryDate}
                    onChange={iso => setFormDeliveryDate(iso || tomorrowIso)}
                    labelPrefix=""
                    allowEmpty={false}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Nama Pelanggan *
                  </label>
                  <input
                    type="text"
                    required
                    value={formCustomerName}
                    onChange={e => setFormCustomerName(e.target.value)}
                    placeholder="Contoh: BP UCE BADDRUDIN"
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 font-semibold text-slate-900 uppercase focus:outline-none focus:border-blue-600 focus:bg-white"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    No. Faktur *
                  </label>
                  <input
                    type="text"
                    required
                    value={formNoInvoice}
                    onChange={e => setFormNoInvoice(e.target.value)}
                    placeholder="FJ02-1126-1384"
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 font-mono font-semibold text-slate-900 uppercase focus:outline-none focus:border-blue-600 focus:bg-white"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Status Validasi Marketing
                  </label>
                  <ModernValidationDropdown
                    value={formStatus}
                    onChange={val => setFormStatus(val as MarketingValidationStatus)}
                    minWidthClass="w-full"
                    options={[
                      {
                        value: 'Menunggu Validasi',
                        label: 'Menunggu Validasi',
                        badge: 'PENDING',
                        badgeTone: 'amber'
                      },
                      {
                        value: 'Tervalidasi Siap Kirim',
                        label: 'Tervalidasi Siap Kirim',
                        badge: 'SIAP KIRIM',
                        badgeTone: 'emerald'
                      },
                      {
                        value: 'Revisi',
                        label: 'Revisi',
                        badge: 'REVISI',
                        badgeTone: 'rose'
                      }
                    ]}
                  />
                </div>
              </div>

              {/* Rincian Baris Barang */}
              <div className="space-y-2 pt-2 border-t border-slate-200">
                <div className="flex items-center justify-between">
                  <label className="font-bold text-slate-800">
                    Rincian Barang (Keterangan Barang, Kts. Faktur, sat, Harga satuan, %, Diskon, Total Harga)
                  </label>
                  <button
                    type="button"
                    onClick={handleAddLineItemRow}
                    className="px-2.5 py-1 rounded-lg bg-blue-50 text-blue-600 border border-blue-200 font-semibold text-[11px] cursor-pointer hover:bg-blue-100"
                  >
                    + Tambah Baris Barang
                  </button>
                </div>

                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {formLineItems.map((li, idx) => (
                    <div
                      key={li.id}
                      className="grid grid-cols-6 sm:grid-cols-12 gap-2 items-center bg-slate-50 p-2.5 sm:p-2 rounded-xl border border-slate-200"
                    >
                      <div className="col-span-6 sm:col-span-4">
                        <input
                          type="text"
                          required
                          value={li.keteranganBarang}
                          onChange={e => handleUpdateLineItemRow(idx, 'keteranganBarang', e.target.value)}
                          placeholder="Keterangan Barang"
                          className="w-full px-2 py-1.5 rounded-lg bg-white border border-slate-200 text-[11px] font-semibold text-slate-900 uppercase"
                        />
                      </div>
                      <div className="col-span-2 sm:col-span-1">
                        <input
                          type="number"
                          min={1}
                          value={li.ktsFaktur}
                          onChange={e => handleUpdateLineItemRow(idx, 'ktsFaktur', Number(e.target.value))}
                          placeholder="Kts"
                          className="w-full px-1.5 py-1.5 rounded-lg bg-white border border-slate-200 text-[11px] text-center font-mono text-slate-900"
                        />
                      </div>
                      <div className="col-span-2 sm:col-span-1">
                        <input
                          type="text"
                          value={li.satuan}
                          onChange={e => handleUpdateLineItemRow(idx, 'satuan', e.target.value)}
                          placeholder="SAT"
                          className="w-full px-1.5 py-1.5 rounded-lg bg-white border border-slate-200 text-[11px] text-center uppercase font-semibold text-slate-900"
                        />
                      </div>
                      <div className="col-span-2 sm:col-span-2">
                        <input
                          type="number"
                          min={0}
                          value={li.hargaSatuan || ''}
                          onChange={e => handleUpdateLineItemRow(idx, 'hargaSatuan', Number(e.target.value))}
                          placeholder="Harga Satuan"
                          className="w-full px-2 py-1.5 rounded-lg bg-white border border-slate-200 text-[11px] text-right font-mono text-slate-900"
                        />
                      </div>
                      <div className="col-span-2 sm:col-span-1">
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={li.persenDiskon}
                          onChange={e => handleUpdateLineItemRow(idx, 'persenDiskon', e.target.value)}
                          placeholder="%"
                          className="w-full px-1.5 py-1.5 rounded-lg bg-white border border-slate-200 text-[11px] text-center font-mono text-slate-900"
                        />
                      </div>
                      <div className="col-span-3 sm:col-span-2">
                        <div className="px-2 py-1.5 rounded-lg bg-slate-100 text-[11px] text-right font-mono tabular-nums font-bold text-slate-900">
                          {li.totalHarga > 0 ? `Rp ${formatRupiahNumber(li.totalHarga)}` : 'Rp 0'}
                        </div>
                      </div>
                      <div className="col-span-1 text-center">
                        <button
                          type="button"
                          onClick={() => handleRemoveLineItemRow(idx)}
                          className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                          title="Hapus baris"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setIsFormModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
                >
                  Simpan Faktur
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Integrasi WhatsApp Sales */}
      {canManageInvoices && waModalData && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-emerald-600 text-white flex items-center justify-center">
                  <MessageSquare className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {waModalData.title}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Akun User Mgmt: <strong className="text-slate-700">{waModalData.salesName}</strong> ({waModalData.masterSalesNames})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setWaModalData(null)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              {!isPersonalSalesMode && validationUsers.length > 0 && waModalData.salesUserId !== undefined && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Pilih Penerima Sales Marketing (Cabang {activeBranchName})
                  </label>
                  <select
                    value={waModalData.salesUserId}
                    onChange={e => openBatchWaModalForSales(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 font-semibold text-slate-900 cursor-pointer focus:outline-none focus:border-blue-600 focus:bg-white"
                  >
                    {validationUsers.map(u => (
                      <option key={u.id} value={u.id}>
                        {u.fullName} ({getUserRoleDisplayTitle(u.role)})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Nomor WhatsApp Sales (Otomatis dari User Management)
                </label>
                <input
                  type="text"
                  value={waModalData.salesWhatsapp}
                  onChange={e =>
                    setWaModalData(prev => (prev ? { ...prev, salesWhatsapp: e.target.value } : null))
                  }
                  placeholder="Contoh: 0812-3456-7890"
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 font-mono font-semibold text-slate-900 focus:outline-none focus:border-blue-600 focus:bg-white"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Isi Pesan Validasi Faktur
                </label>
                <textarea
                  rows={8}
                  value={waModalData.messageText}
                  onChange={e =>
                    setWaModalData(prev => (prev ? { ...prev, messageText: e.target.value } : null))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-800 focus:outline-none focus:border-blue-600 focus:bg-white"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setWaModalData(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmSendWa}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Kirim ke WhatsApp Sales</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Validasi Semua Otomatis (SPV Marketing & Super Admin) */}
      {canManageInvoices && confirmValidateAllOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Konfirmasi Validasi Semua Faktur
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Perubahan status akan langsung diperbarui dan tersimpan.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isSyncingMysql}
                onClick={() => setConfirmValidateAllOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-1.5 leading-relaxed">
              <p>
                Apakah Anda yakin ingin memvalidasi seluruh{' '}
                <strong className="text-slate-900 tabular-nums">
                  {pendingFilteredInvoices.length} faktur
                </strong>{' '}
                yang berstatus <strong className="text-amber-700">Menunggu Validasi</strong> pada tampilan aktif menjadi{' '}
                <strong className="text-emerald-700">Tervalidasi Siap Kirim</strong>?
              </p>
              {selectedDeliveryDate && (
                <p className="text-[11px] text-slate-500">
                  Filter tanggal aktif: <strong className="text-slate-800">{formatReadableDate(selectedDeliveryDate)}</strong>
                </p>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isSyncingMysql}
                onClick={() => setConfirmValidateAllOpen(false)}
                className="px-4 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isSyncingMysql}
                onClick={() => void handleExecuteValidateAll()}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {isSyncingMysql && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Ya, Validasi Semua ({pendingFilteredInvoices.length})</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus Khusus Super Admin */}
      {isSuperAdmin && deleteConfirmState && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-rose-600 text-white flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {deleteConfirmState.mode === 'single'
                      ? 'Hapus Faktur Permanen'
                      : deleteConfirmState.mode === 'bulk'
                      ? `Hapus ${deleteConfirmState.ids?.length || 0} Faktur Terpilih`
                      : 'Hapus Semua Data Faktur'}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Otoritas Super Admin &middot; Tindakan ini tidak dapat dibatalkan.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isSyncingMysql}
                onClick={() => setDeleteConfirmState(null)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-900 space-y-2 leading-relaxed">
              {deleteConfirmState.mode === 'single' && deleteConfirmState.invoice && (
                <p>
                  Hapus permanen faktur{' '}
                  <strong className="font-mono">{deleteConfirmState.invoice.noInvoice}</strong> atas nama pelanggan{' '}
                  <strong>{deleteConfirmState.invoice.customerName}</strong> beserta seluruh rincian barangnya?
                </p>
              )}

              {deleteConfirmState.mode === 'bulk' && (
                <p>
                  Hapus permanen{' '}
                  <strong className="tabular-nums">{deleteConfirmState.ids?.length || 0} faktur terpilih</strong>{' '}
                  beserta seluruh rincian barangnya?
                </p>
              )}

              {deleteConfirmState.mode === 'all' && (
                <div className="space-y-2">
                  <p>
                    Konfirmasi penghapusan seluruh data faktur beserta rincian barangnya:
                  </p>
                  {selectedDeliveryDate && (
                    <div className="space-y-1.5 pt-1">
                      <label className="flex items-center gap-2 text-xs font-semibold text-rose-950 cursor-pointer">
                        <input
                          type="radio"
                          name="delete-all-scope"
                          checked={deleteConfirmState.deleteAllScope === 'filtered_date'}
                          onChange={() =>
                            setDeleteConfirmState(prev =>
                              prev ? { ...prev, deleteAllScope: 'filtered_date' } : prev
                            )
                          }
                          className="text-rose-600 focus:ring-rose-600 cursor-pointer"
                        />
                        <span>
                          Hanya tanggal {formatReadableDate(selectedDeliveryDate)} ({filteredRecords.length} faktur tampil)
                        </span>
                      </label>
                      <label className="flex items-center gap-2 text-xs font-semibold text-rose-950 cursor-pointer">
                        <input
                          type="radio"
                          name="delete-all-scope"
                          checked={deleteConfirmState.deleteAllScope === 'entire_table'}
                          onChange={() =>
                            setDeleteConfirmState(prev =>
                              prev ? { ...prev, deleteAllScope: 'entire_table' } : prev
                            )
                          }
                          className="text-rose-600 focus:ring-rose-600 cursor-pointer"
                        />
                        <span>
                          Seluruh {records.length} data faktur yang tersimpan akan dihapus permanen dan tidak dapat dikembalikan
                        </span>
                      </label>
                    </div>
                  )}
                  {!selectedDeliveryDate && (
                    <p className="font-semibold">
                      Seluruh {records.length} data faktur yang tersimpan akan dihapus permanen dan tidak dapat dikembalikan.
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isSyncingMysql}
                onClick={() => setDeleteConfirmState(null)}
                className="px-4 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isSyncingMysql}
                onClick={() => void handleExecuteDeleteConfirmed()}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {isSyncingMysql && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Ya, Hapus Permanen</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
