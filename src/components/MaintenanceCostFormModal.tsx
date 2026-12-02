import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  Check,
  ChevronDown,
  CreditCard,
  Receipt,
  Search,
  Truck,
  X,
} from 'lucide-react';
import { Fleet, MaintenanceCategory, MaintenancePaymentStatus } from '../types';

export interface MaintenanceCostFormState {
  fleetId: string;
  serviceDate: string;
  category: MaintenanceCategory;
  workTitle: string;
  workshopName: string;
  odometerKm: number;
  partsCost: number;
  laborCost: number;
  otherCost: number;
  paymentStatus: MaintenancePaymentStatus;
  invoiceNumber: string;
  nextServiceKm: string;
  nextServiceDate: string;
  receiptPhotoUrl: string;
  notes: string;
}

export interface MaintenanceCategoryOption {
  value: MaintenanceCategory;
  label: string;
  badgeClass?: string;
}

interface MaintenanceCostFormModalProps {
  isOpen: boolean;
  isEditing: boolean;
  isSaving: boolean;
  fleets: Fleet[];
  categories: MaintenanceCategoryOption[];
  paymentStatuses: MaintenancePaymentStatus[];
  formState: MaintenanceCostFormState;
  setFormState: React.Dispatch<React.SetStateAction<MaintenanceCostFormState>>;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  onCompressReceipt: (file: File) => Promise<string>;
}

function formatRupiah(amount: number): string {
  const rounded = Math.round(Number(amount || 0));
  return `Rp ${rounded.toLocaleString('id-ID')}`;
}

function formatFleetDisplay(fleet: Fleet): string {
  const code = (fleet.initialCode || '').trim();
  const plate = (fleet.plateNumber || '').trim();
  const vType = (fleet.vehicleType || 'Armada').trim();
  const identity = code && plate && code.toUpperCase() !== plate.toUpperCase()
    ? `${code} / ${plate}`
    : code || plate || 'ARM';
  return `[${identity}] — ${vType}`;
}

export const MaintenanceCostFormModal: React.FC<MaintenanceCostFormModalProps> = ({
  isOpen,
  isEditing,
  isSaving,
  fleets,
  categories,
  paymentStatuses,
  formState,
  setFormState,
  onClose,
  onSubmit,
  onCompressReceipt,
}) => {
  const [isFleetDropdownOpen, setIsFleetDropdownOpen] = useState(false);
  const [fleetSearch, setFleetSearch] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  const fleetDropdownRef = useRef<HTMLDivElement | null>(null);
  const receiptInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setIsFleetDropdownOpen(false);
      setFleetSearch('');
      setValidationError(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isFleetDropdownOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        fleetDropdownRef.current &&
        !fleetDropdownRef.current.contains(event.target as Node)
      ) {
        setIsFleetDropdownOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsFleetDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isFleetDropdownOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleEscModal = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isFleetDropdownOpen && !isSaving) {
        onClose();
      }
    };
    document.addEventListener('keydown', handleEscModal);
    return () => document.removeEventListener('keydown', handleEscModal);
  }, [isOpen, isFleetDropdownOpen, isSaving, onClose]);

  const selectedFleet = useMemo(
    () => fleets.find((f) => f.id === formState.fleetId) || null,
    [fleets, formState.fleetId]
  );

  const filteredFleets = useMemo(() => {
    const q = fleetSearch.trim().toLowerCase();
    if (!q) return fleets;
    return fleets.filter((f) =>
      `${f.initialCode || ''} ${f.plateNumber || ''} ${f.vehicleType || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [fleets, fleetSearch]);

  const totalCost =
    Number(formState.partsCost || 0) +
    Number(formState.laborCost || 0) +
    Number(formState.otherCost || 0);

  if (!isOpen) return null;

  const handleFormSubmit = (e: React.FormEvent) => {
    if (!formState.fleetId) {
      e.preventDefault();
      setValidationError('Silakan pilih armada terlebih dahulu.');
      setIsFleetDropdownOpen(true);
      return;
    }
    setValidationError(null);
    onSubmit(e);
  };

  return (
    <div
      className="fixed inset-0 z-[1300] bg-slate-900/40 flex items-center justify-center p-4 overflow-y-auto"
      onClick={() => !isSaving && onClose()}
      role="dialog"
      aria-modal="true"
      aria-labelledby="maintenance-cost-modal-title"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden"
      >
        {/* 1. HEADER MODAL (TETAP DI ATAS, TIDAK PERNAH TERPOTONG) */}
        <div className="shrink-0 border-b border-slate-200 px-5 py-3.5 flex items-center justify-between gap-3 bg-white">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center shrink-0">
              <Receipt className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="maintenance-cost-modal-title"
                className="text-sm font-bold text-slate-900 truncate"
              >
                {isEditing
                  ? 'Edit Biaya Servis & Pemeliharaan'
                  : 'Catat Biaya Servis & Pemeliharaan'}
              </h2>
              <p className="text-[11px] text-slate-500 truncate">
                Catat rincian pekerjaan bengkel, sparepart, jasa, dan nota armada.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            aria-label="Tutup modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer shrink-0 disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* FORM WRAPPER (FLEX-1 + MIN-H-0 AGAR BODY SCROLLABLE & FOOTER PINNED) */}
        <form
          onSubmit={handleFormSubmit}
          className="flex flex-col flex-1 min-h-0 overflow-hidden"
        >
          {/* 2. BADAN FORM SCROLLABLE */}
          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-3.5 text-xs">
            {validationError && (
              <div className="px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 flex items-center gap-2 font-medium">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{validationError}</span>
              </div>
            )}

            {/* Baris 1: Custom Flat Fleet Dropdown & Tanggal Servis */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="relative" ref={fleetDropdownRef}>
                <label className="block font-semibold text-slate-700 mb-1">
                  Pilih Armada <span className="text-rose-500">*</span>
                </label>
                <button
                  type="button"
                  onClick={() => setIsFleetDropdownOpen((prev) => !prev)}
                  className={`w-full px-3 py-2 rounded-lg border bg-white text-left flex items-center justify-between gap-2 transition-colors cursor-pointer focus:outline-none ${
                    isFleetDropdownOpen
                      ? 'border-blue-600'
                      : validationError && !formState.fleetId
                      ? 'border-rose-400'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Truck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span
                      className={`truncate ${
                        selectedFleet
                          ? 'text-slate-900 font-semibold'
                          : 'text-slate-400 font-normal'
                      }`}
                    >
                      {selectedFleet
                        ? formatFleetDisplay(selectedFleet)
                        : '-- Pilih Armada --'}
                    </span>
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                      isFleetDropdownOpen ? 'rotate-180 text-blue-600' : ''
                    }`}
                  />
                </button>

                {isFleetDropdownOpen && (
                  <div className="absolute left-0 right-0 top-full mt-1.5 z-30 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col max-h-60">
                    <div className="p-2 border-b border-slate-100 bg-slate-50 shrink-0">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={fleetSearch}
                          onChange={(e) => setFleetSearch(e.target.value)}
                          placeholder="Cari kode, plat nomor, atau tipe..."
                          autoFocus
                          className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-600"
                        />
                      </div>
                    </div>

                    <div className="overflow-y-auto divide-y divide-slate-100">
                      {filteredFleets.length === 0 ? (
                        <div className="px-3 py-4 text-center text-slate-400 text-[11px]">
                          Armada tidak ditemukan
                        </div>
                      ) : (
                        filteredFleets.map((fl) => {
                          const isSelected = fl.id === formState.fleetId;
                          return (
                            <button
                              key={fl.id}
                              type="button"
                              onClick={() => {
                                setFormState((prev) => ({
                                  ...prev,
                                  fleetId: fl.id,
                                  odometerKm: fl.odometerKm || prev.odometerKm,
                                }));
                                setValidationError(null);
                                setIsFleetDropdownOpen(false);
                                setFleetSearch('');
                              }}
                              className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                                isSelected
                                  ? 'bg-blue-50 text-blue-700 font-semibold'
                                  : 'bg-white text-slate-800 hover:bg-slate-50'
                              }`}
                            >
                              <span className="truncate">{formatFleetDisplay(fl)}</span>
                              {isSelected && (
                                <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Tanggal Servis <span className="text-rose-500">*</span>
                </label>
                <input
                  type="date"
                  required
                  value={formState.serviceDate}
                  onChange={(e) =>
                    setFormState((p) => ({ ...p, serviceDate: e.target.value }))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 text-slate-900 font-mono focus:outline-none focus:border-blue-600"
                />
              </div>
            </div>

            {/* Baris 2: Kategori Perawatan & Nama Bengkel */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Kategori Perawatan <span className="text-rose-500">*</span>
                </label>
                <select
                  value={formState.category}
                  onChange={(e) =>
                    setFormState((p) => ({
                      ...p,
                      category: e.target.value as MaintenanceCategory,
                    }))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 text-slate-900 focus:outline-none focus:border-blue-600 cursor-pointer"
                >
                  {categories.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Nama Bengkel / Mekanik <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={formState.workshopName}
                  onChange={(e) =>
                    setFormState((p) => ({ ...p, workshopName: e.target.value }))
                  }
                  placeholder="Contoh: Bengkel Mitsubishi / Mekanik Internal"
                  className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 text-slate-900 focus:outline-none focus:border-blue-600"
                />
              </div>
            </div>

            {/* Baris 3: Uraian Pekerjaan */}
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Uraian Pekerjaan Servis <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={formState.workTitle}
                onChange={(e) =>
                  setFormState((p) => ({ ...p, workTitle: e.target.value }))
                }
                placeholder="Contoh: Ganti Oli Mesin + Filter Solar + Kampas Rem Depan"
                className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 text-slate-900 focus:outline-none focus:border-blue-600"
              />
            </div>

            {/* Baris 4: Rincian Biaya */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Biaya Sparepart (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  value={formState.partsCost}
                  onChange={(e) =>
                    setFormState((p) => ({
                      ...p,
                      partsCost: Number(e.target.value || 0),
                    }))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 text-slate-900 font-mono tabular-nums focus:outline-none focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Biaya Jasa Bengkel (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  value={formState.laborCost}
                  onChange={(e) =>
                    setFormState((p) => ({
                      ...p,
                      laborCost: Number(e.target.value || 0),
                    }))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 text-slate-900 font-mono tabular-nums focus:outline-none focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Biaya Lainnya / Derek (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  value={formState.otherCost}
                  onChange={(e) =>
                    setFormState((p) => ({
                      ...p,
                      otherCost: Number(e.target.value || 0),
                    }))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 text-slate-900 font-mono tabular-nums focus:outline-none focus:border-blue-600"
                />
              </div>
            </div>

            {/* Total Biaya Banner (Strict Flat) */}
            <div className="px-3.5 py-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-700 flex items-center gap-1.5">
                <CreditCard className="w-4 h-4 text-blue-600 shrink-0" />
                <span>Total Biaya Pemeliharaan</span>
              </span>
              <span className="text-sm font-bold font-mono tabular-nums text-blue-600">
                {formatRupiah(totalCost)}
              </span>
            </div>

            {/* Baris 5: Odometer, No. Nota, Status Pembayaran */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Odometer Saat Servis (KM)
                </label>
                <input
                  type="number"
                  min={0}
                  value={formState.odometerKm}
                  onChange={(e) =>
                    setFormState((p) => ({
                      ...p,
                      odometerKm: Number(e.target.value || 0),
                    }))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 text-slate-900 font-mono tabular-nums focus:outline-none focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  No. Nota / Faktur Bengkel
                </label>
                <input
                  type="text"
                  value={formState.invoiceNumber}
                  onChange={(e) =>
                    setFormState((p) => ({ ...p, invoiceNumber: e.target.value }))
                  }
                  placeholder="Opsional"
                  className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 text-slate-900 font-mono focus:outline-none focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Status Pembayaran
                </label>
                <select
                  value={formState.paymentStatus}
                  onChange={(e) =>
                    setFormState((p) => ({
                      ...p,
                      paymentStatus: e.target.value as MaintenancePaymentStatus,
                    }))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 text-slate-900 focus:outline-none focus:border-blue-600 cursor-pointer"
                >
                  {paymentStatuses.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Baris 6: Estimasi Servis Berikutnya */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Estimasi Servis Berikutnya (KM)
                </label>
                <input
                  type="number"
                  min={0}
                  value={formState.nextServiceKm}
                  onChange={(e) =>
                    setFormState((p) => ({ ...p, nextServiceKm: e.target.value }))
                  }
                  placeholder="Opsional (misal: 125000)"
                  className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 text-slate-900 font-mono tabular-nums focus:outline-none focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Estimasi Tanggal Berikutnya
                </label>
                <input
                  type="date"
                  value={formState.nextServiceDate}
                  onChange={(e) =>
                    setFormState((p) => ({ ...p, nextServiceDate: e.target.value }))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 text-slate-900 font-mono focus:outline-none focus:border-blue-600"
                />
              </div>
            </div>

            {/* Baris 7: Foto Nota / Kwitansi */}
            <div className="border border-slate-200 rounded-lg p-3 bg-slate-50 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-lg bg-white border border-slate-200 flex items-center justify-center overflow-hidden shrink-0">
                  {formState.receiptPhotoUrl ? (
                    <img
                      src={formState.receiptPhotoUrl}
                      alt="Nota"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Camera className="w-4 h-4 text-slate-400" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-slate-800 truncate">
                    Foto Nota / Kwitansi Bengkel
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    Opsional &mdash; otomatis dikompres &amp; disimpan ke server
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <input
                  ref={receiptInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    try {
                      const dataUrl = await onCompressReceipt(file);
                      setFormState((p) => ({ ...p, receiptPhotoUrl: dataUrl }));
                    } catch {
                      // Abaikan jika file gambar tidak valid
                    }
                  }}
                />
                {formState.receiptPhotoUrl && (
                  <button
                    type="button"
                    onClick={() =>
                      setFormState((p) => ({ ...p, receiptPhotoUrl: '' }))
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-semibold cursor-pointer"
                  >
                    Hapus
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => receiptInputRef.current?.click()}
                  className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 font-semibold cursor-pointer"
                >
                  {formState.receiptPhotoUrl ? 'Ganti Foto' : 'Upload Nota'}
                </button>
              </div>
            </div>

            {/* Baris 8: Catatan Tambahan */}
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Catatan Tambahan
              </label>
              <textarea
                rows={2}
                value={formState.notes}
                onChange={(e) =>
                  setFormState((p) => ({ ...p, notes: e.target.value }))
                }
                placeholder="Catatan garansi servis, keluhan awal driver, atau detail sparepart..."
                className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 text-slate-900 focus:outline-none focus:border-blue-600"
              />
            </div>
          </div>

          {/* 3. FOOTER MODAL (PINNED DI BAWAH, TIDAK IKUT SCROLL) */}
          <div className="shrink-0 border-t border-slate-200 bg-slate-50 px-5 py-3 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="px-4 py-2 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              {isSaving
                ? 'Menyimpan...'
                : isEditing
                ? 'Simpan Perubahan'
                : 'Simpan Data Servis'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
