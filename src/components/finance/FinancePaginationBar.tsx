import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export const FINANCE_PAGE_SIZE_OPTIONS = [25, 50, 100] as const;
export type FinancePageSize = (typeof FINANCE_PAGE_SIZE_OPTIONS)[number];

interface FinancePaginationBarProps {
  totalItems: number;
  currentPage: number;
  pageSize: FinancePageSize;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: FinancePageSize) => void;
  itemLabel?: string;
}

const buildPageNumbers = (currentPage: number, totalPages: number): Array<number | 'ellipsis'> => {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages: Array<number | 'ellipsis'> = [1];
  const left = Math.max(2, currentPage - 1);
  const right = Math.min(totalPages - 1, currentPage + 1);

  if (left > 2) pages.push('ellipsis');
  for (let p = left; p <= right; p++) {
    pages.push(p);
  }
  if (right < totalPages - 1) pages.push('ellipsis');
  pages.push(totalPages);
  return pages;
};

export const FinancePaginationBar: React.FC<FinancePaginationBarProps> = ({
  totalItems,
  currentPage,
  pageSize,
  onPageChange,
  onPageSizeChange,
  itemLabel = 'faktur'
}) => {
  if (totalItems <= 0) return null;

  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIdx = (safePage - 1) * pageSize + 1;
  const endIdx = Math.min(totalItems, safePage * pageSize);
  const pageNumbers = buildPageNumbers(safePage, totalPages);

  return (
    <div className="px-4 py-3 bg-white border-t border-slate-200 flex flex-col md:flex-row md:items-center md:justify-between gap-3 text-xs">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-slate-600 font-medium tabular-nums">
          Menampilkan{' '}
          <strong className="text-slate-900 font-mono">
            {startIdx.toLocaleString('id-ID')}–{endIdx.toLocaleString('id-ID')}
          </strong>{' '}
          dari{' '}
          <strong className="text-slate-900 font-mono">
            {totalItems.toLocaleString('id-ID')}
          </strong>{' '}
          {itemLabel}
        </span>

        <div className="inline-flex items-center gap-1.5">
          <span className="text-slate-500">Baris:</span>
          <select
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value) as FinancePageSize)}
            aria-label="Jumlah baris per halaman"
            className="h-8 px-2 rounded-lg bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 focus:outline-none focus:bg-white focus:border-blue-600 cursor-pointer"
          >
            {FINANCE_PAGE_SIZE_OPTIONS.map(size => (
              <option key={size} value={size}>
                {size} / hal
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => onPageChange(safePage - 1)}
          disabled={safePage <= 1}
          className="h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed font-semibold inline-flex items-center gap-1 cursor-pointer transition shadow-none"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          <span>Sebelumnya</span>
        </button>

        {pageNumbers.map((item, idx) =>
          item === 'ellipsis' ? (
            <span
              key={`ellipsis-${idx}`}
              className="h-8 px-2 inline-flex items-center justify-center text-slate-400 font-mono select-none"
            >
              ...
            </span>
          ) : (
            <button
              key={item}
              type="button"
              onClick={() => onPageChange(item)}
              aria-current={item === safePage ? 'page' : undefined}
              className={`h-8 min-w-[32px] px-2.5 rounded-lg border text-xs font-mono font-semibold cursor-pointer transition shadow-none ${
                item === safePage
                  ? 'bg-blue-600 border-blue-600 text-white'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {item}
            </button>
          )
        )}

        <button
          type="button"
          onClick={() => onPageChange(safePage + 1)}
          disabled={safePage >= totalPages}
          className="h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed font-semibold inline-flex items-center gap-1 cursor-pointer transition shadow-none"
        >
          <span>Berikutnya</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
