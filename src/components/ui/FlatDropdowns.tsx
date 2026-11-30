import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, Truck, User, X } from 'lucide-react';

export interface FlatSelectOption {
  value: string;
  label: string;
  sublabel?: string;
}

interface FlatSelectProps {
  label: string;
  value: string;
  options: FlatSelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  emptyOptionLabel?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  required?: boolean;
  disabled?: boolean;
  className?: string;
}

const normalizeSearchText = (raw: string): string =>
  String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const levenshteinDistance = (a: string, b: string): number => {
  if (a === b) return 0;
  if (!a) return b.length;
  if (!b) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const curr = [i];
    for (let j = 1; j <= b.length; j += 1) {
      curr[j] = Math.min(
        curr[j - 1] + 1,
        prev[j] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
    prev = curr;
  }
  return prev[b.length];
};

const matchCrewScore = (candidateName: string, queryRaw: string): number => {
  const q = normalizeSearchText(queryRaw);
  if (!q) return 100;
  const name = normalizeSearchText(candidateName);
  if (!name) return 0;
  if (name === q) return 1000;
  if (name.startsWith(q)) return 900;
  if (name.includes(q)) return 800;

  const queryTokens = q.split(' ').filter(Boolean);
  const nameTokens = name.split(' ').filter(Boolean);
  if (queryTokens.length === 0) return 100;

  let total = 0;
  for (const qt of queryTokens) {
    let bestToken = 0;
    for (const nt of nameTokens) {
      if (nt === qt) {
        bestToken = Math.max(bestToken, 120);
      } else if (nt.startsWith(qt)) {
        bestToken = Math.max(bestToken, 100);
      } else if (nt.includes(qt)) {
        bestToken = Math.max(bestToken, 85);
      } else if (qt.length >= 3) {
        const dist = levenshteinDistance(qt, nt.slice(0, Math.max(qt.length, Math.min(nt.length, qt.length + 1))));
        const fullDist = levenshteinDistance(qt, nt);
        const minDist = Math.min(dist, fullDist);
        if (minDist <= 1) {
          bestToken = Math.max(bestToken, 65);
        }
      }
    }
    if (bestToken === 0) return 0;
    total += bestToken;
  }
  return total;
};

export const FlatSelect: React.FC<FlatSelectProps> = ({
  label,
  value,
  options,
  onChange,
  placeholder = 'Pilih salah satu',
  emptyOptionLabel,
  searchable = false,
  searchPlaceholder = 'Cari...',
  required = false,
  disabled = false,
  className = ''
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    if (searchable) {
      window.setTimeout(() => inputRef.current?.focus(), 10);
    }
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, searchable]);

  const selected = options.find(opt => opt.value === value) || null;
  const filtered = useMemo(() => {
    const q = normalizeSearchText(query);
    if (!q) return options;
    return options.filter(opt => {
      const hay = normalizeSearchText(`${opt.label} ${opt.sublabel || ''}`);
      return hay.includes(q);
    });
  }, [options, query]);

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <span className="mb-1.5 block text-[13px] font-semibold text-slate-700 dark:text-slate-300">
        {label}
        {required && <span className="ml-0.5 text-rose-500">*</span>}
      </span>
      <button
        type="button"
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => {
          if (disabled) return;
          setOpen(prev => {
            const next = !prev;
            if (!next) setQuery('');
            return next;
          });
        }}
        className={`flex min-h-[44px] w-full items-center justify-between gap-2.5 rounded-lg border px-3.5 py-2 text-left text-[14.5px] font-medium transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
          open
            ? 'border-blue-600 bg-white ring-2 ring-blue-600/15 dark:border-blue-500 dark:bg-slate-900'
            : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800/80'
        }`}
      >
        <span className={`truncate ${selected ? 'text-slate-900 dark:text-slate-100' : 'text-slate-400 dark:text-slate-500'}`}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown
          size={17}
          className={`shrink-0 text-slate-400 transition-transform duration-150 ${open ? 'rotate-180 text-blue-600' : ''}`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          className="absolute left-0 right-0 z-50 mt-1.5 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900"
        >
          {searchable && (
            <div className="border-b border-slate-100 bg-slate-50/70 p-2 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="relative flex items-center">
                <Search size={15} className="pointer-events-none absolute left-2.5 text-slate-400" />
                <input
                  ref={inputRef}
                  type="text"
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                  placeholder={searchPlaceholder}
                  className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-7 text-[13.5px] font-medium text-slate-900 placeholder-slate-400 outline-none focus:border-blue-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className="absolute right-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    aria-label="Hapus pencarian"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="max-h-60 overflow-y-auto p-1.5 space-y-0.5">
            {emptyOptionLabel && (
              <button
                type="button"
                role="option"
                aria-selected={value === ''}
                onClick={() => {
                  onChange('');
                  setQuery('');
                  setOpen(false);
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-[13.5px] font-medium transition-colors cursor-pointer ${
                  value === ''
                    ? 'bg-blue-50 text-blue-700 font-semibold dark:bg-blue-500/15 dark:text-blue-300'
                    : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <span>{emptyOptionLabel}</span>
                {value === '' && <Check size={15} className="shrink-0 text-blue-600 dark:text-blue-400" />}
              </button>
            )}

            {filtered.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs font-medium text-slate-400">
                Tidak ada pilihan yang cocok.
              </div>
            ) : (
              filtered.map(opt => {
                const isSelected = opt.value === value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      onChange(opt.value);
                      setQuery('');
                      setOpen(false);
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-[13.5px] transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-blue-50 text-blue-700 font-semibold dark:bg-blue-500/15 dark:text-blue-300'
                        : 'text-slate-800 font-medium hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {opt.label}
                      {opt.sublabel && (
                        <span className="ml-1.5 text-xs font-normal text-slate-400">
                          · {opt.sublabel}
                        </span>
                      )}
                    </span>
                    {isSelected && <Check size={15} className="shrink-0 text-blue-600 dark:text-blue-400" />}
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

export interface FlatFleetOption {
  id: string;
  initialLabel: string;
  statusText: string;
  statusTone: 'ready' | 'kirim' | 'terjadwal' | 'servis';
}

interface FlatFleetSelectProps {
  label: string;
  value: string;
  options: FlatFleetOption[];
  onChange: (fleetId: string) => void;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
}

const FLEET_TONE_CLASSES: Record<FlatFleetOption['statusTone'], string> = {
  ready: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
  kirim: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30',
  terjadwal: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
  servis: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30'
};

export const FlatFleetSelect: React.FC<FlatFleetSelectProps> = ({
  label,
  value,
  options,
  onChange,
  placeholder = 'Pilih armada...',
  required = false,
  disabled = false
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    window.setTimeout(() => inputRef.current?.focus(), 10);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const selected = options.find(opt => opt.id === value) || null;
  const filtered = useMemo(() => {
    const q = normalizeSearchText(query);
    if (!q) return options;
    return options.filter(opt =>
      normalizeSearchText(`${opt.initialLabel} ${opt.statusText}`).includes(q)
    );
  }, [options, query]);

  return (
    <div ref={rootRef} className="relative">
      <span className="mb-1.5 block text-[13px] font-semibold text-slate-700 dark:text-slate-300">
        {label}
        {required && <span className="ml-0.5 text-rose-500">*</span>}
      </span>
      <button
        type="button"
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => {
          if (disabled) return;
          setOpen(prev => {
            const next = !prev;
            if (!next) setQuery('');
            return next;
          });
        }}
        className={`flex min-h-[44px] w-full items-center justify-between gap-2.5 rounded-lg border px-3.5 py-2 text-left text-[14.5px] font-medium transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
          open
            ? 'border-blue-600 bg-white ring-2 ring-blue-600/15 dark:border-blue-500 dark:bg-slate-900'
            : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800/80'
        }`}
      >
        {selected ? (
          <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-2">
              <Truck size={15} className="shrink-0 text-blue-600 dark:text-blue-400" />
              <span className="truncate font-bold text-slate-900 dark:text-slate-100">
                {selected.initialLabel}
              </span>
              <span className="text-slate-400">—</span>
              <span className="truncate text-[13.5px] text-slate-600 dark:text-slate-300">
                {selected.statusText}
              </span>
            </span>
            <span
              className={`shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${FLEET_TONE_CLASSES[selected.statusTone]}`}
            >
              {selected.statusTone === 'ready'
                ? 'Ready'
                : selected.statusTone === 'servis'
                ? 'Servis'
                : selected.statusTone === 'terjadwal'
                ? 'Terjadwal'
                : 'Kirim'}
            </span>
          </span>
        ) : (
          <span className="truncate text-slate-400 dark:text-slate-500">{placeholder}</span>
        )}
        <ChevronDown
          size={17}
          className={`shrink-0 text-slate-400 transition-transform duration-150 ${open ? 'rotate-180 text-blue-600' : ''}`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          className="absolute left-0 right-0 z-50 mt-1.5 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900"
        >
          <div className="border-b border-slate-100 bg-slate-50/70 p-2 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="relative flex items-center">
              <Search size={15} className="pointer-events-none absolute left-2.5 text-slate-400" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Cari inisial armada atau status..."
                className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-7 text-[13.5px] font-medium text-slate-900 placeholder-slate-400 outline-none focus:border-blue-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute right-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  aria-label="Hapus pencarian armada"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          <div className="max-h-64 overflow-y-auto p-1.5 space-y-0.5">
            {filtered.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs font-medium text-slate-400">
                Armada tidak ditemukan.
              </div>
            ) : (
              filtered.map(opt => {
                const isSelected = opt.id === value;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      onChange(opt.id);
                      setQuery('');
                      setOpen(false);
                    }}
                    className={`flex w-full items-center justify-between gap-2.5 rounded-lg px-3 py-2 text-left transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300'
                        : 'text-slate-800 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800'
                    }`}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2 text-[13.5px]">
                      <span className={`font-bold whitespace-nowrap ${isSelected ? 'text-blue-700 dark:text-blue-300' : 'text-slate-900 dark:text-white'}`}>
                        {opt.initialLabel}
                      </span>
                      <span className="text-slate-400">—</span>
                      <span className="truncate font-medium text-slate-600 dark:text-slate-300">
                        {opt.statusText}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${FLEET_TONE_CLASSES[opt.statusTone]}`}
                      >
                        {opt.statusText.split(' • ')[0]}
                      </span>
                      {isSelected && <Check size={15} className="text-blue-600 dark:text-blue-400" />}
                    </div>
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

export interface SearchableCrewOption {
  id: string;
  name: string;
  roleLabel: string;
}

interface SearchableCrewSelectProps {
  label: string;
  value: string;
  options: SearchableCrewOption[];
  onChange: (crewId: string) => void;
  emptyLabel?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
}

export const SearchableCrewSelect: React.FC<SearchableCrewSelectProps> = ({
  label,
  value,
  options,
  onChange,
  emptyLabel = 'Belum ditentukan',
  searchPlaceholder = 'Ketik nama kru...',
  disabled = false
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    window.setTimeout(() => inputRef.current?.focus(), 10);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const selected = options.find(opt => opt.id === value) || null;
  const filtered = useMemo(() => {
    const trimmed = query.trim();
    if (!trimmed) return options;
    return options
      .map(opt => ({
        opt,
        score: matchCrewScore(opt.name, trimmed)
      }))
      .filter(item => item.score > 0)
      .sort((a, b) => b.score - a.score || a.opt.name.localeCompare(b.opt.name, 'id'))
      .map(item => item.opt);
  }, [options, query]);

  return (
    <div ref={rootRef} className="relative">
      <span className="mb-1.5 block text-[13px] font-semibold text-slate-700 dark:text-slate-300">
        {label}
      </span>
      <button
        type="button"
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => {
          if (disabled) return;
          setOpen(prev => {
            const next = !prev;
            if (!next) setQuery('');
            return next;
          });
        }}
        className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg border px-3.5 py-2 text-left text-[14.5px] font-medium transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
          open
            ? 'border-blue-600 bg-white ring-2 ring-blue-600/15 dark:border-blue-500 dark:bg-slate-900'
            : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800/80'
        }`}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <User size={15} className={`shrink-0 ${selected ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400'}`} />
          {selected ? (
            <span className="flex min-w-0 items-center gap-1.5 truncate">
              <span className="truncate font-semibold text-slate-900 dark:text-slate-100">
                {selected.name}
              </span>
              <span className="shrink-0 text-xs font-medium text-slate-500 dark:text-slate-400">
                ({selected.roleLabel})
              </span>
            </span>
          ) : (
            <span className="truncate text-slate-500 dark:text-slate-400">{emptyLabel}</span>
          )}
        </span>
        <ChevronDown
          size={17}
          className={`shrink-0 text-slate-400 transition-transform duration-150 ${open ? 'rotate-180 text-blue-600' : ''}`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          className="absolute left-0 right-0 z-50 mt-1.5 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900"
        >
          <div className="border-b border-slate-100 bg-slate-50/70 p-2 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="relative flex items-center">
              <Search size={15} className="pointer-events-none absolute left-2.5 text-slate-400" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder={searchPlaceholder}
                className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-7 text-[13.5px] font-medium text-slate-900 placeholder-slate-400 outline-none focus:border-blue-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute right-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  aria-label="Hapus pencarian nama"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          <div className="max-h-60 overflow-y-auto p-1.5 space-y-0.5">
            <button
              type="button"
              role="option"
              aria-selected={value === ''}
              onClick={() => {
                onChange('');
                setQuery('');
                setOpen(false);
              }}
              className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-[13.5px] font-medium transition-colors cursor-pointer ${
                value === ''
                  ? 'bg-blue-50 text-blue-700 font-semibold dark:bg-blue-500/15 dark:text-blue-300'
                  : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              <span>{emptyLabel}</span>
              {value === '' && <Check size={15} className="shrink-0 text-blue-600 dark:text-blue-400" />}
            </button>

            <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

            {filtered.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs font-medium text-slate-400">
                Nama kru tidak ditemukan.
              </div>
            ) : (
              filtered.map(opt => {
                const isSelected = opt.id === value;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      onChange(opt.id);
                      setQuery('');
                      setOpen(false);
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-[13.5px] transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-blue-50 text-blue-700 font-semibold dark:bg-blue-500/15 dark:text-blue-300'
                        : 'text-slate-800 font-medium hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {opt.name}
                    </span>
                    <span className="flex items-center gap-2 shrink-0">
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                          isSelected
                            ? 'border-blue-200 bg-white text-blue-700 dark:border-blue-500/40 dark:bg-blue-950/60 dark:text-blue-300'
                            : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {opt.roleLabel}
                      </span>
                      {isSelected && <Check size={15} className="text-blue-600 dark:text-blue-400" />}
                    </span>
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
