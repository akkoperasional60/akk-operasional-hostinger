import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar as CalendarIcon,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  Loader2,
  PackageCheck,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  X
} from 'lucide-react';
import {
  PurchaseCalendarEvent,
  PurchaseCalendarPoStatus,
  purchaseCalendarService
} from '../../services/purchaseCalendarService';
import { useToast } from '../../context/ToastContext';

const ID_MONTHS = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

const ID_SHORT_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'
];

const WEEKDAYS = ['MINGGU', 'SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT', 'SABTU'];

const EVENT_CATEGORIES = [
  'Hari Raya & Puasa',
  'Hajatan & Syawal',
  'Hari Raya',
  'Akhir Tahun',
  'Musim Haji',
  'Musim Kemarau',
  'Musim Hujan',
  'Keagamaan & Musiman',
  'Pendidikan',
  'Hari Nasional',
  'Moment Tahunan'
];

const getTodayWibIso = (): string => {
  try {
    return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
};

const formatDateShort = (iso: string): string => {
  const parts = String(iso || '').slice(0, 10).split('-');
  if (parts.length !== 3) return iso || '-';
  const [year, m, d] = parts;
  return `${d} ${ID_SHORT_MONTHS[Number(m) - 1] || m} ${year}`;
};

const formatRangeLabel = (startIso: string, endIso: string): string => {
  if (!endIso || startIso === endIso) return formatDateShort(startIso);
  const [sy, sm, sd] = startIso.split('-');
  const [ey, em, ed] = endIso.split('-');
  if (sy === ey) {
    return `${sd} ${ID_SHORT_MONTHS[Number(sm) - 1] || sm} – ${ed} ${ID_SHORT_MONTHS[Number(em) - 1] || em} ${ey}`;
  }
  return `${formatDateShort(startIso)} – ${formatDateShort(endIso)}`;
};

const computeTargetOrderDate = (startIso: string): string => {
  const [y, m, d] = String(startIso).slice(0, 10).split('-').map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return '-';
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCMonth(dt.getUTCMonth() - 3);
  return formatDateShort(dt.toISOString().slice(0, 10));
};

const getPoStatusMeta = (status: PurchaseCalendarPoStatus, isUrgent?: boolean) => {
  if (status === 'sudah_po') {
    return {
      label: 'Sudah PO',
      pillClass: 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100',
      badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      dotClass: 'bg-emerald-500'
    };
  }
  if (status === 'sebagian_po') {
    return {
      label: 'Sebagian PO',
      pillClass: 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100',
      badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
      dotClass: 'bg-blue-600'
    };
  }
  if (isUrgent) {
    return {
      label: 'Belum PO (Segera)',
      pillClass: 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100',
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      dotClass: 'bg-amber-500'
    };
  }
  return {
    label: 'Belum PO',
    pillClass: 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
    dotClass: 'bg-rose-500'
  };
};

interface EventFormState {
  title: string;
  startDate: string;
  endDate: string;
  category: string;
  notes: string;
  initialItemsText: string;
}

export const PurchasingEventCalendar: React.FC = () => {
  const { addNotification } = useToast();
  const detailPanelRef = useRef<HTMLDivElement | null>(null);
  const todayIso = useMemo(() => getTodayWibIso(), []);
  const [todayYear, todayMonth] = useMemo(() => todayIso.split('-').map(Number), [todayIso]);

  const [viewYear, setViewYear] = useState<number>(todayYear);
  const [viewMonth, setViewMonth] = useState<number>(todayMonth); // 1-12
  const [selectedDateIso, setSelectedDateIso] = useState<string>(todayIso);
  const [selectedEventId, setSelectedEventId] = useState<string>('');

  const [events, setEvents] = useState<PurchaseCalendarEvent[]>([]);
  const [urgentReminders, setUrgentReminders] = useState<PurchaseCalendarEvent[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSeeding, setIsSeeding] = useState<boolean>(false);
  const [togglingItemId, setTogglingItemId] = useState<string>('');
  const [updatingEventId, setUpdatingEventId] = useState<string>('');

  // Quick add item state
  const [newItemName, setNewItemName] = useState('');
  const [newItemSpec, setNewItemSpec] = useState('');
  const [newItemQty, setNewItemQty] = useState('');
  const [newItemSupplier, setNewItemSupplier] = useState('');
  const [isAddingItem, setIsAddingItem] = useState(false);

  // Add/Edit Event modal
  const [eventModalOpen, setEventModalOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<PurchaseCalendarEvent | null>(null);
  const [isSavingEvent, setIsSavingEvent] = useState(false);
  const [eventForm, setEventForm] = useState<EventFormState>({
    title: '',
    startDate: todayIso,
    endDate: todayIso,
    category: 'Moment Tahunan',
    notes: '',
    initialItemsText: ''
  });

  // Delete confirmation modal
  const [deleteTargetEvent, setDeleteTargetEvent] = useState<PurchaseCalendarEvent | null>(null);
  const [isDeletingEvent, setIsDeletingEvent] = useState(false);

  const loadCalendar = useCallback(async (keepSelection = true) => {
    setIsLoading(true);
    try {
      const res = await purchaseCalendarService.fetchCalendar();
      setEvents(res.events || []);
      setUrgentReminders(res.urgentReminders || []);
      if (!keepSelection || !selectedEventId) {
        const firstUrgent = res.urgentReminders?.[0];
        const firstEvent = firstUrgent || res.events?.[0];
        if (firstEvent) setSelectedEventId(firstEvent.id);
      } else {
        const stillExists = (res.events || []).some((e) => e.id === selectedEventId);
        if (!stillExists) {
          const fallback = res.urgentReminders?.[0] || res.events?.[0];
          setSelectedEventId(fallback ? fallback.id : '');
        }
      }
    } catch (err: any) {
      addNotification('sla_warning', 'Gagal Memuat Kalender', err?.message || 'Tidak dapat mengambil data kalender PO.');
    } finally {
      setIsLoading(false);
    }
  }, [addNotification, selectedEventId]);

  useEffect(() => {
    void loadCalendar(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedEvent = useMemo(
    () => events.find((e) => e.id === selectedEventId) || null,
    [events, selectedEventId]
  );

  // Events occurring in currently displayed month
  const monthPrefix = `${viewYear}-${String(viewMonth).padStart(2, '0')}`;
  const monthStartIso = `${monthPrefix}-01`;
  const daysInViewMonth = new Date(Date.UTC(viewYear, viewMonth, 0)).getUTCDate();
  const monthEndIso = `${monthPrefix}-${String(daysInViewMonth).padStart(2, '0')}`;

  const eventsInViewMonth = useMemo(
    () =>
      events.filter(
        (ev) => ev.startDate <= monthEndIso && ev.endDate >= monthStartIso
      ),
    [events, monthStartIso, monthEndIso]
  );

  // Build 35/42 day grid cells
  const calendarCells = useMemo(() => {
    const firstWeekday = new Date(Date.UTC(viewYear, viewMonth - 1, 1)).getUTCDay(); // 0=Sun
    const totalCells = firstWeekday + daysInViewMonth > 35 ? 42 : 35;
    const cells: Array<{
      iso: string;
      dayNumber: number;
      inCurrentMonth: boolean;
      dayEvents: PurchaseCalendarEvent[];
    }> = [];

    for (let i = 0; i < totalCells; i++) {
      const offset = i - firstWeekday;
      const dt = new Date(Date.UTC(viewYear, viewMonth - 1, 1 + offset));
      const iso = dt.toISOString().slice(0, 10);
      const inCurrentMonth = dt.getUTCMonth() === viewMonth - 1 && dt.getUTCFullYear() === viewYear;
      const dayEvents = events.filter((ev) => ev.startDate <= iso && ev.endDate >= iso);
      cells.push({
        iso,
        dayNumber: dt.getUTCDate(),
        inCurrentMonth,
        dayEvents
      });
    }
    return cells;
  }, [viewYear, viewMonth, daysInViewMonth, events]);

  const goPrevMonth = () => {
    if (viewMonth === 1) {
      setViewYear((y) => y - 1);
      setViewMonth(12);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goNextMonth = () => {
    if (viewMonth === 12) {
      setViewYear((y) => y + 1);
      setViewMonth(1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const goToday = () => {
    setViewYear(todayYear);
    setViewMonth(todayMonth);
    setSelectedDateIso(todayIso);
  };

  const focusEventInPanel = (ev: PurchaseCalendarEvent) => {
    setSelectedEventId(ev.id);
    setSelectedDateIso(ev.startDate);
    const [y, m] = ev.startDate.split('-').map(Number);
    if (Number.isFinite(y) && Number.isFinite(m)) {
      setViewYear(y);
      setViewMonth(m);
    }
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setTimeout(() => {
        detailPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    }
  };

  const handleSeedTemplate = async () => {
    setIsSeeding(true);
    try {
      const res = await purchaseCalendarService.seedTemplate();
      await loadCalendar(false);
      addNotification(
        'schedule',
        'Template Kalender Moment Dimuat',
        res.insertedEvents > 0
          ? `${res.insertedEvents} event dan ${res.insertedItems} barang PO berhasil ditambahkan ke kalender.`
          : 'Seluruh event dan item template master sudah tersedia pada kalender.'
      );
    } catch (err: any) {
      addNotification('sla_warning', 'Gagal Memuat Template', err?.message || 'Terjadi kesalahan saat memuat template.');
    } finally {
      setIsSeeding(false);
    }
  };

  const handleMarkEventSudahPo = async (ev: PurchaseCalendarEvent) => {
    setUpdatingEventId(ev.id);
    try {
      await purchaseCalendarService.updateEvent(ev.id, {
        poStatus: 'sudah_po',
        markAllItemsOrdered: true
      });
      await loadCalendar(true);
      addNotification('schedule', 'Status PO Diperbarui', `${ev.title} ditandai Sudah PO.`);
    } catch (err: any) {
      addNotification('sla_warning', 'Gagal Memperbarui Status', err?.message || 'Tidak dapat menandai Sudah PO.');
    } finally {
      setUpdatingEventId('');
    }
  };

  const handleToggleItem = async (itemId: string, nextVal: boolean) => {
    setTogglingItemId(itemId);
    try {
      const res = await purchaseCalendarService.toggleItemOrdered(itemId, nextVal);
      setEvents((prev) =>
        prev.map((ev) => {
          if (ev.id !== res.item.eventId) return ev;
          const updatedItems = ev.items.map((it) =>
            it.id === itemId ? { ...it, isOrdered: res.item.isOrdered, orderedAt: res.item.orderedAt } : it
          );
          return {
            ...ev,
            poStatus: res.eventPoStatus,
            orderedItems: updatedItems.filter((i) => i.isOrdered).length,
            items: updatedItems
          };
        })
      );
      setUrgentReminders((prev) =>
        prev
          .map((ev) => {
            if (ev.id !== res.item.eventId) return ev;
            const updatedItems = ev.items.map((it) =>
              it.id === itemId ? { ...it, isOrdered: res.item.isOrdered, orderedAt: res.item.orderedAt } : it
            );
            return {
              ...ev,
              poStatus: res.eventPoStatus,
              orderedItems: updatedItems.filter((i) => i.isOrdered).length,
              items: updatedItems
            };
          })
          .filter((ev) => ev.poStatus !== 'sudah_po')
      );
    } catch (err: any) {
      addNotification('sla_warning', 'Gagal Memperbarui Item PO', err?.message || 'Coba ulangi beberapa saat lagi.');
    } finally {
      setTogglingItemId('');
    }
  };

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEvent || !newItemName.trim()) return;
    setIsAddingItem(true);
    try {
      await purchaseCalendarService.addItemToEvent(selectedEvent.id, {
        itemName: newItemName.trim(),
        specification: newItemSpec.trim() || undefined,
        targetQty: newItemQty.trim() || undefined,
        supplierName: newItemSupplier.trim() || undefined
      });
      setNewItemName('');
      setNewItemSpec('');
      setNewItemQty('');
      setNewItemSupplier('');
      await loadCalendar(true);
      addNotification('schedule', 'Barang PO Ditambahkan', 'Item berhasil disimpan ke agenda event.');
    } catch (err: any) {
      addNotification('sla_warning', 'Gagal Menambah Barang', err?.message || 'Tidak dapat menyimpan item baru.');
    } finally {
      setIsAddingItem(false);
    }
  };

  const handleDeleteItem = async (itemId: string) => {
    setTogglingItemId(itemId);
    try {
      await purchaseCalendarService.deleteItem(itemId);
      await loadCalendar(true);
    } catch (err: any) {
      addNotification('sla_warning', 'Gagal Menghapus Barang', err?.message || 'Item gagal dihapus.');
    } finally {
      setTogglingItemId('');
    }
  };

  const openCreateEventModal = (defaultDate?: string) => {
    const start = defaultDate || selectedDateIso || todayIso;
    setEditingEvent(null);
    setEventForm({
      title: '',
      startDate: start,
      endDate: start,
      category: 'Moment Tahunan',
      notes: '',
      initialItemsText: ''
    });
    setEventModalOpen(true);
  };

  const openEditEventModal = (ev: PurchaseCalendarEvent) => {
    setEditingEvent(ev);
    setEventForm({
      title: ev.title,
      startDate: ev.startDate,
      endDate: ev.endDate,
      category: ev.category,
      notes: ev.notes || '',
      initialItemsText: ''
    });
    setEventModalOpen(true);
  };

  const handleSaveEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eventForm.title.trim()) {
      addNotification('sla_warning', 'Judul Wajib Diisi', 'Masukkan nama event atau moment.');
      return;
    }
    if (eventForm.endDate < eventForm.startDate) {
      addNotification('sla_warning', 'Tanggal Tidak Valid', 'Tanggal selesai harus sama atau setelah tanggal mulai.');
      return;
    }
    setIsSavingEvent(true);
    try {
      if (editingEvent) {
        await purchaseCalendarService.updateEvent(editingEvent.id, {
          title: eventForm.title.trim(),
          startDate: eventForm.startDate,
          endDate: eventForm.endDate,
          category: eventForm.category,
          notes: eventForm.notes.trim()
        });
        await loadCalendar(true);
        addNotification('schedule', 'Event Diperbarui', `${eventForm.title.trim()} berhasil disimpan.`);
      } else {
        const parsedItems = eventForm.initialItemsText
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean)
          .map((line) => {
            const [itemName, specification] = line.split('|').map((s) => s.trim());
            return { itemName, ...(specification ? { specification } : {}) };
          });
        const res = await purchaseCalendarService.createEvent({
          title: eventForm.title.trim(),
          startDate: eventForm.startDate,
          endDate: eventForm.endDate,
          category: eventForm.category,
          notes: eventForm.notes.trim() || undefined,
          items: parsedItems
        });
        await loadCalendar(false);
        if (res.event) focusEventInPanel(res.event);
        addNotification('schedule', 'Event Baru Ditambahkan', `${eventForm.title.trim()} berhasil disimpan.`);
      }
      setEventModalOpen(false);
    } catch (err: any) {
      addNotification('sla_warning', 'Gagal Menyimpan Event', err?.message || 'Terjadi kesalahan saat menyimpan event.');
    } finally {
      setIsSavingEvent(false);
    }
  };

  const handleConfirmDeleteEvent = async () => {
    if (!deleteTargetEvent) return;
    setIsDeletingEvent(true);
    try {
      await purchaseCalendarService.deleteEvent(deleteTargetEvent.id);
      setDeleteTargetEvent(null);
      await loadCalendar(false);
      addNotification('schedule', 'Event Dihapus', `${deleteTargetEvent.title} telah dihapus.`);
    } catch (err: any) {
      addNotification('sla_warning', 'Gagal Menghapus Event', err?.message || 'Event gagal dihapus.');
    } finally {
      setIsDeletingEvent(false);
    }
  };

  return (
    <div className="bg-slate-50 min-h-full space-y-4">
      {/* Header Halaman */}
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
            Kalender Event &amp; Persiapan PO Supplier
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Rencanakan order barang musiman dan pantau pengingat otomatis H-3 bulan sebelum event.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <button
            type="button"
            onClick={() => void loadCalendar(true)}
            disabled={isLoading}
            className="h-9 px-3 rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 text-slate-500 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Segarkan</span>
          </button>

          <button
            type="button"
            onClick={() => void handleSeedTemplate()}
            disabled={isSeeding}
            className="h-9 px-3.5 rounded-lg bg-white hover:bg-slate-50 text-blue-600 border border-blue-200 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-60"
          >
            {isSeeding ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4" />
            )}
            <span>Muat Template Kalender Moment</span>
          </button>

          <button
            type="button"
            onClick={() => openCreateEventModal()}
            className="h-9 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Tambah Event</span>
          </button>
        </div>
      </div>

      {/* 1. BANNER NOTIFIKASI PENGINGAT PO (H-3 BULAN / <= 90 HARI) */}
      {urgentReminders.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-amber-100 border border-amber-200 flex items-center justify-center text-amber-700 shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-bold text-amber-950">
                  Pengingat Order Supplier (H-3 Bulan Sebelum Event)
                </h3>
                <p className="text-xs text-amber-800">
                  {urgentReminders.length} event akan berlangsung dalam ≤ 90 hari ke depan dan masih membutuhkan tindak lanjut PO.
                </p>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-lg bg-amber-100 border border-amber-200 text-xs font-bold text-amber-900 self-start sm:self-center">
              {urgentReminders.length} Agenda Prioritas
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
            {urgentReminders.map((ev) => {
              const pendingItems = Math.max(0, ev.totalItems - ev.orderedItems);
              const isBusy = updatingEventId === ev.id;
              return (
                <div
                  key={ev.id}
                  className="bg-white border border-amber-200 rounded-lg p-3 flex flex-col justify-between gap-2.5"
                >
                  <div className="space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-sm font-bold text-slate-900 leading-snug">
                        {ev.title}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 text-xs font-bold font-mono shrink-0">
                        {ev.daysUntilEvent === 0 ? 'Hari Ini' : `H-${ev.daysUntilEvent} Hari`}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 flex items-center gap-2 flex-wrap">
                      <span className="font-mono">{formatRangeLabel(ev.startDate, ev.endDate)}</span>
                      <span>•</span>
                      <span className="font-semibold text-amber-800">
                        {ev.totalItems > 0
                          ? `${pendingItems} dari ${ev.totalItems} barang belum PO`
                          : 'Belum ada status Sudah PO'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-1 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => focusEventInPanel(ev)}
                      className="flex-1 h-8 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition cursor-pointer"
                    >
                      Buka Daftar PO
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleMarkEventSudahPo(ev)}
                      className="h-8 px-2.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-semibold transition cursor-pointer disabled:opacity-60"
                    >
                      {isBusy ? 'Menyimpan...' : 'Tandai Sudah PO'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 2 & 3. KONTEN UTAMA: KALENDER KIRI (col-span-8) + PANEL DETAIL KANAN (col-span-4) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* KOLOM KIRI: KALENDER BULANAN INTERAKTIF */}
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
          {/* Toolbar Kalender */}
          <div className="px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={goPrevMonth}
                className="w-8 h-8 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-700 cursor-pointer"
                aria-label="Bulan sebelumnya"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <div className="flex items-center gap-1.5">
                <select
                  value={viewMonth}
                  onChange={(e) => setViewMonth(Number(e.target.value))}
                  aria-label="Pilih bulan"
                  className="h-8 bg-slate-50 border border-slate-200 rounded-lg px-2.5 text-sm font-bold text-slate-900 focus:outline-none focus:border-blue-600 cursor-pointer"
                >
                  {ID_MONTHS.map((name, idx) => (
                    <option key={name} value={idx + 1}>
                      {name}
                    </option>
                  ))}
                </select>
                <select
                  value={viewYear}
                  onChange={(e) => setViewYear(Number(e.target.value))}
                  aria-label="Pilih tahun"
                  className="h-8 bg-slate-50 border border-slate-200 rounded-lg px-2.5 text-sm font-bold font-mono text-slate-900 focus:outline-none focus:border-blue-600 cursor-pointer"
                >
                  {[todayYear - 1, todayYear, todayYear + 1, todayYear + 2].map((yr) => (
                    <option key={yr} value={yr}>
                      {yr}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={goNextMonth}
                className="w-8 h-8 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-700 cursor-pointer"
                aria-label="Bulan berikutnya"
              >
                <ChevronRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={goToday}
                className="h-8 px-2.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Hari Ini
              </button>
            </div>

            {/* Legenda Status PO */}
            <div className="flex items-center gap-3 text-xs text-slate-600 flex-wrap">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-rose-500 inline-block" />
                Belum PO
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-amber-500 inline-block" />
                Masuk H-3 Bln
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-blue-600 inline-block" />
                Sebagian PO
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" />
                Sudah PO
              </span>
            </div>
          </div>

          {/* Grid Header Hari */}
          <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50">
            {WEEKDAYS.map((day) => (
              <div
                key={day}
                className="py-2 text-center text-[11px] font-bold tracking-wider text-slate-500 border-r last:border-r-0 border-slate-200"
              >
                {day}
              </div>
            ))}
          </div>

          {/* Grid Tanggal 7 Kolom */}
          {isLoading && events.length === 0 ? (
            <div className="p-12 flex flex-col items-center justify-center gap-2 text-slate-500">
              <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
              <span className="text-sm font-medium">Memuat kalender event pembelian...</span>
            </div>
          ) : (
            <div className="grid grid-cols-7">
              {calendarCells.map((cell, idx) => {
                const isToday = cell.iso === todayIso;
                const isSelectedDay = cell.iso === selectedDateIso;
                const isLastRow = idx >= calendarCells.length - 7;

                return (
                  <div
                    key={cell.iso}
                    onClick={() => {
                      setSelectedDateIso(cell.iso);
                      if (cell.dayEvents.length > 0) {
                        setSelectedEventId(cell.dayEvents[0].id);
                      }
                    }}
                    className={`min-h-[92px] sm:min-h-[104px] p-1.5 border-r border-slate-200 ${
                      (idx + 1) % 7 === 0 ? 'border-r-0' : ''
                    } ${!isLastRow ? 'border-b' : ''} transition cursor-pointer flex flex-col gap-1 ${
                      !cell.inCurrentMonth
                        ? 'bg-slate-50/70 text-slate-400'
                        : isSelectedDay
                        ? 'bg-blue-50/50'
                        : 'bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className={`text-xs font-mono font-bold w-6 h-6 rounded-md flex items-center justify-center ${
                          isToday
                            ? 'bg-blue-600 text-white'
                            : isSelectedDay
                            ? 'bg-blue-100 text-blue-700'
                            : cell.inCurrentMonth
                            ? 'text-slate-700'
                            : 'text-slate-400'
                        }`}
                      >
                        {cell.dayNumber}
                      </span>

                      {cell.inCurrentMonth && cell.dayEvents.length === 0 && isSelectedDay && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openCreateEventModal(cell.iso);
                          }}
                          className="text-[10px] font-semibold text-blue-600 hover:underline px-1"
                          title="Tambah event di tanggal ini"
                        >
                          + Event
                        </button>
                      )}
                    </div>

                    <div className="space-y-1 overflow-hidden">
                      {cell.dayEvents.slice(0, 2).map((ev) => {
                        const isUrgent = ev.poStatus !== 'sudah_po' && ev.daysUntilEvent >= 0 && ev.daysUntilEvent <= 90;
                        const meta = getPoStatusMeta(ev.poStatus, isUrgent);
                        const isSelectedEv = selectedEventId === ev.id;
                        return (
                          <button
                            key={ev.id}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedDateIso(cell.iso);
                              setSelectedEventId(ev.id);
                            }}
                            className={`w-full text-left px-1.5 py-0.5 rounded text-[11px] font-semibold border truncate flex items-center gap-1 transition cursor-pointer ${
                              meta.pillClass
                            } ${isSelectedEv ? 'ring-1 ring-blue-600' : ''}`}
                            title={`${ev.title} (${ev.orderedItems}/${ev.totalItems} barang PO)`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${meta.dotClass}`} />
                            <span className="truncate">{ev.title}</span>
                          </button>
                        );
                      })}
                      {cell.dayEvents.length > 2 && (
                        <div className="text-[10px] font-semibold text-slate-500 px-1">
                          +{cell.dayEvents.length - 2} agenda lainnya
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Ringkasan Event Bulan Aktif */}
          <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700">
                Agenda Bulan {ID_MONTHS[viewMonth - 1]} {viewYear} ({eventsInViewMonth.length})
              </span>
              {events.length === 0 && !isLoading && (
                <button
                  type="button"
                  onClick={() => void handleSeedTemplate()}
                  className="text-xs font-semibold text-blue-600 hover:underline cursor-pointer"
                >
                  Klik untuk muat template master 12 bulan
                </button>
              )}
            </div>

            {eventsInViewMonth.length === 0 ? (
              <p className="text-xs text-slate-500">
                Belum ada event terjadwal di bulan {ID_MONTHS[viewMonth - 1]} {viewYear}.
              </p>
            ) : (
              <div className="flex items-center gap-2 flex-wrap">
                {eventsInViewMonth.map((ev) => {
                  const isUrgent = ev.poStatus !== 'sudah_po' && ev.daysUntilEvent >= 0 && ev.daysUntilEvent <= 90;
                  const meta = getPoStatusMeta(ev.poStatus, isUrgent);
                  const active = selectedEventId === ev.id;
                  return (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={() => focusEventInPanel(ev)}
                      className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-2 transition cursor-pointer ${
                        active
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white text-slate-800 border-slate-200 hover:border-blue-400'
                      }`}
                    >
                      <span className={`w-2 h-2 rounded-full ${active ? 'bg-white' : meta.dotClass}`} />
                      <span>{ev.title}</span>
                      <span className={`font-mono text-[11px] ${active ? 'text-blue-100' : 'text-slate-500'}`}>
                        ({ev.orderedItems}/{ev.totalItems})
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* KOLOM KANAN: PANEL DETAIL AGENDA & CHECKLIST BARANG PO */}
        <div
          ref={detailPanelRef}
          className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
        >
          {!selectedEvent ? (
            <div className="p-8 text-center space-y-3">
              <div className="w-11 h-11 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400 mx-auto">
                <CalendarIcon className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-slate-900">Pilih Event di Kalender</h3>
                <p className="text-xs text-slate-500">
                  Klik agenda pada kalender untuk melihat rincian tanggal, batas H-3 bulan order, dan daftar barang PO.
                </p>
              </div>
              {events.length === 0 && (
                <button
                  type="button"
                  onClick={() => void handleSeedTemplate()}
                  disabled={isSeeding}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition cursor-pointer"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>Muat Template Kalender Moment</span>
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Header Panel Detail */}
              <div className="p-4 border-b border-slate-200 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                        {selectedEvent.category}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                          getPoStatusMeta(
                            selectedEvent.poStatus,
                            selectedEvent.poStatus !== 'sudah_po' &&
                              selectedEvent.daysUntilEvent >= 0 &&
                              selectedEvent.daysUntilEvent <= 90
                          ).badgeClass
                        }`}
                      >
                        {
                          getPoStatusMeta(
                            selectedEvent.poStatus,
                            selectedEvent.poStatus !== 'sudah_po' &&
                              selectedEvent.daysUntilEvent >= 0 &&
                              selectedEvent.daysUntilEvent <= 90
                          ).label
                        }
                      </span>
                    </div>
                    <h3 className="text-base font-bold text-slate-900 leading-snug">
                      {selectedEvent.title}
                    </h3>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditEventModal(selectedEvent)}
                      className="w-8 h-8 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 flex items-center justify-center text-slate-600 cursor-pointer"
                      title="Edit Event"
                      aria-label="Edit Event"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTargetEvent(selectedEvent)}
                      className="w-8 h-8 rounded-lg bg-white hover:bg-rose-50 border border-slate-200 hover:border-rose-200 flex items-center justify-center text-rose-600 cursor-pointer"
                      title="Hapus Event"
                      aria-label="Hapus Event"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Rentang Tanggal & Target Order H-3 Bulan */}
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Pelaksanaan Event:</span>
                    <span className="font-mono font-bold text-slate-900">
                      {formatRangeLabel(selectedEvent.startDate, selectedEvent.endDate)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Target Order (H-3 Bulan):</span>
                    <span className="font-mono font-semibold text-blue-600">
                      {computeTargetOrderDate(selectedEvent.startDate)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Hitung Mundur Event:</span>
                    <span className="font-mono font-semibold text-slate-800 flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      {selectedEvent.daysUntilEvent > 0
                        ? `H-${selectedEvent.daysUntilEvent} Hari`
                        : selectedEvent.daysUntilEvent === 0
                        ? 'Berlangsung Hari Ini'
                        : `Lewat ${Math.abs(selectedEvent.daysUntilEvent)} Hari`}
                    </span>
                  </div>
                </div>

                {selectedEvent.notes && (
                  <p className="text-xs text-slate-600 leading-relaxed">{selectedEvent.notes}</p>
                )}

                {/* Progress Checklist & Aksi Cepat Sudah PO */}
                <div className="flex items-center justify-between gap-2 pt-1">
                  <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                    <PackageCheck className="w-4 h-4 text-blue-600" />
                    <span>
                      Daftar Barang PO ({selectedEvent.orderedItems}/{selectedEvent.totalItems} Selesai)
                    </span>
                  </div>
                  {selectedEvent.poStatus !== 'sudah_po' && (
                    <button
                      type="button"
                      disabled={updatingEventId === selectedEvent.id}
                      onClick={() => void handleMarkEventSudahPo(selectedEvent)}
                      className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer disabled:opacity-60"
                    >
                      Tandai Semua Sudah PO
                    </button>
                  )}
                </div>
              </div>

              {/* Checklist Item Barang */}
              <div className="divide-y divide-slate-200 max-h-[380px] overflow-y-auto">
                {selectedEvent.items.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    Belum ada daftar barang pada event ini. Tambahkan item PO di bawah.
                  </div>
                ) : (
                  selectedEvent.items.map((item) => {
                    const busy = togglingItemId === item.id;
                    return (
                      <div
                        key={item.id}
                        className={`px-4 py-2.5 flex items-start gap-2.5 transition ${
                          item.isOrdered ? 'bg-emerald-50/40' : 'bg-white hover:bg-slate-50'
                        }`}
                      >
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleToggleItem(item.id, !item.isOrdered)}
                          aria-label={`Tandai ${item.itemName} ${item.isOrdered ? 'belum PO' : 'sudah PO'}`}
                          className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 transition cursor-pointer ${
                            item.isOrdered
                              ? 'bg-emerald-600 border-emerald-600 text-white'
                              : 'bg-white border-slate-300 hover:border-blue-600'
                          }`}
                        >
                          {busy ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : item.isOrdered ? (
                            <Check className="w-3 h-3 stroke-[3]" />
                          ) : null}
                        </button>

                        <div
                          onClick={() => !busy && void handleToggleItem(item.id, !item.isOrdered)}
                          className="min-w-0 flex-1 cursor-pointer"
                        >
                          <div
                            className={`text-xs sm:text-sm font-semibold leading-snug ${
                              item.isOrdered ? 'line-through text-slate-400' : 'text-slate-900'
                            }`}
                          >
                            {item.itemName}
                          </div>
                          {(item.specification || item.targetQty || item.supplierName) && (
                            <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1.5 flex-wrap">
                              {item.specification && <span>{item.specification}</span>}
                              {item.targetQty && (
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono">
                                  Qty: {item.targetQty}
                                </span>
                              )}
                              {item.supplierName && (
                                <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 font-medium">
                                  {item.supplierName}
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDeleteItem(item.id)}
                          className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer shrink-0"
                          title="Hapus barang"
                          aria-label={`Hapus ${item.itemName}`}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Form Tambah Cepat Item PO Baru */}
              <form
                onSubmit={(e) => void handleAddItem(e)}
                className="p-3.5 bg-slate-50 border-t border-slate-200 space-y-2"
              >
                <div className="text-xs font-bold text-slate-700">Tambah Barang PO Baru</div>
                <input
                  type="text"
                  value={newItemName}
                  onChange={(e) => setNewItemName(e.target.value)}
                  placeholder="Nama barang (misal: Toples Panen Raya)"
                  required
                  className="w-full h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-600"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={newItemSpec}
                    onChange={(e) => setNewItemSpec(e.target.value)}
                    placeholder="Ukuran / Ket. (opsional)"
                    className="h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-600"
                  />
                  <input
                    type="text"
                    value={newItemQty}
                    onChange={(e) => setNewItemQty(e.target.value)}
                    placeholder="Target Qty (opsional)"
                    className="h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-600"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newItemSupplier}
                    onChange={(e) => setNewItemSupplier(e.target.value)}
                    placeholder="Nama Supplier (opsional)"
                    className="flex-1 h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-600"
                  />
                  <button
                    type="submit"
                    disabled={isAddingItem || !newItemName.trim()}
                    className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1 transition cursor-pointer shrink-0"
                  >
                    {isAddingItem ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                    <span>Tambah</span>
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>

      {/* MODAL TAMBAH / EDIT EVENT */}
      {eventModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={(e) => void handleSaveEvent(e)}
            className="bg-white border border-slate-200 rounded-xl max-w-xl w-full max-h-[90vh] flex flex-col overflow-hidden"
          >
            <div className="shrink-0 px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CalendarIcon className="w-4 h-4 text-blue-600" />
                <h3 className="text-base font-bold text-slate-900">
                  {editingEvent ? 'Edit Agenda Event & PO' : 'Tambah Event & Daftar PO Baru'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEventModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                aria-label="Tutup modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 flex-1 overflow-y-auto space-y-3.5 text-sm">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Nama Event / Moment <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={eventForm.title}
                  onChange={(e) => setEventForm((f) => ({ ...f, title: e.target.value }))}
                  placeholder="Contoh: Ramadhan & Idul Fitri"
                  className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200 text-sm text-slate-900 focus:outline-none focus:border-blue-600"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Tanggal Mulai</label>
                  <input
                    type="date"
                    required
                    value={eventForm.startDate}
                    onChange={(e) =>
                      setEventForm((f) => ({
                        ...f,
                        startDate: e.target.value,
                        endDate: f.endDate < e.target.value ? e.target.value : f.endDate
                      }))
                    }
                    className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200 text-sm font-mono text-slate-900 focus:outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Tanggal Selesai</label>
                  <input
                    type="date"
                    required
                    value={eventForm.endDate}
                    min={eventForm.startDate}
                    onChange={(e) => setEventForm((f) => ({ ...f, endDate: e.target.value }))}
                    className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200 text-sm font-mono text-slate-900 focus:outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Kategori Moment</label>
                <select
                  value={eventForm.category}
                  onChange={(e) => setEventForm((f) => ({ ...f, category: e.target.value }))}
                  className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200 text-sm text-slate-900 focus:outline-none focus:border-blue-600"
                >
                  {EVENT_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Catatan Persiapan PO</label>
                <textarea
                  rows={2}
                  value={eventForm.notes}
                  onChange={(e) => setEventForm((f) => ({ ...f, notes: e.target.value }))}
                  placeholder="Catatan lead time supplier atau keterangan tambahan..."
                  className="w-full p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-sm text-slate-900 focus:outline-none focus:border-blue-600"
                />
              </div>

              {!editingEvent && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Daftar Awal Barang PO (Opsional, 1 barang per baris)
                  </label>
                  <textarea
                    rows={4}
                    value={eventForm.initialItemsText}
                    onChange={(e) => setEventForm((f) => ({ ...f, initialItemsText: e.target.value }))}
                    placeholder={'Dos Parcel Lebaran\nKresek | uk. 10, 15, 24, 28\nPaper Bowl'}
                    className="w-full p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono text-slate-900 focus:outline-none focus:border-blue-600"
                  />
                  <span className="text-[11px] text-slate-500 mt-1 block">
                    Gunakan pemisah <code className="font-mono">|</code> bila ingin menyertakan spesifikasi/ukuran.
                  </span>
                </div>
              )}
            </div>

            <div className="shrink-0 px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEventModalOpen(false)}
                className="h-9 px-4 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs sm:text-sm font-semibold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isSavingEvent}
                className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {isSavingEvent ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                <span>{editingEvent ? 'Simpan Perubahan' : 'Simpan Event'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL KONFIRMASI HAPUS EVENT */}
      {deleteTargetEvent && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="shrink-0 px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Hapus Agenda Event</h3>
              <button
                type="button"
                onClick={() => setDeleteTargetEvent(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 flex-1 overflow-y-auto text-sm text-slate-600 space-y-2">
              <p>
                Hapus event <strong className="text-slate-900">{deleteTargetEvent.title}</strong> beserta{' '}
                <strong>{deleteTargetEvent.totalItems}</strong> daftar barang PO di dalamnya?
              </p>
            </div>

            <div className="shrink-0 px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTargetEvent(null)}
                className="h-9 px-4 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs sm:text-sm font-semibold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isDeletingEvent}
                onClick={() => void handleConfirmDeleteEvent()}
                className="h-9 px-4 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {isDeletingEvent ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                <span>Ya, Hapus</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
