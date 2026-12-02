import { logisticsStore } from './store';

export type PurchaseCalendarPoStatus = 'belum_po' | 'sebagian_po' | 'sudah_po';

export interface PurchaseCalendarItem {
  id: string;
  eventId: string;
  itemName: string;
  specification?: string;
  targetQty?: string;
  supplierName?: string;
  isOrdered: boolean;
  orderedAt?: string;
}

export interface PurchaseCalendarEvent {
  id: string;
  title: string;
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
  category: string;
  notes?: string;
  poStatus: PurchaseCalendarPoStatus;
  createdBy?: string;
  createdAt?: string;
  daysUntilEvent: number;
  totalItems: number;
  orderedItems: number;
  items: PurchaseCalendarItem[];
}

export interface PurchaseCalendarResponse {
  success: boolean;
  events: PurchaseCalendarEvent[];
  urgentReminders: PurchaseCalendarEvent[];
  urgentCount: number;
}

let cachedUrgentCount = 0;

export const getCachedPurchaseCalendarUrgentCount = (): number => cachedUrgentCount;

const notifyCalendarSubscribers = (urgentCount: number) => {
  cachedUrgentCount = urgentCount;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('purchase-calendar-updated', { detail: { urgentCount } })
    );
  }
};

const apiJson = async <T>(url: string, options: RequestInit = {}): Promise<T> => {
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers: logisticsStore.buildSessionAuthHeaders({
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers as Record<string, string> | undefined)
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.success === false) {
    throw new Error(data?.error || data?.message || `Permintaan gagal (${res.status})`);
  }
  return data as T;
};

export const purchaseCalendarService = {
  async fetchCalendar(): Promise<PurchaseCalendarResponse> {
    const data = await apiJson<PurchaseCalendarResponse>('/api/purchase-calendar');
    notifyCalendarSubscribers(Number(data.urgentCount || 0));
    return data;
  },

  async createEvent(payload: {
    title: string;
    startDate: string;
    endDate: string;
    category: string;
    notes?: string;
    items?: Array<{
      itemName: string;
      specification?: string;
      targetQty?: string;
      supplierName?: string;
    }>;
  }): Promise<{ event: PurchaseCalendarEvent; urgentCount: number }> {
    const data = await apiJson<{ success: boolean; event: PurchaseCalendarEvent; urgentCount: number }>(
      '/api/purchase-calendar/events',
      {
        method: 'POST',
        body: JSON.stringify(payload)
      }
    );
    notifyCalendarSubscribers(Number(data.urgentCount || 0));
    return data;
  },

  async updateEvent(
    eventId: string,
    payload: {
      title?: string;
      startDate?: string;
      endDate?: string;
      category?: string;
      notes?: string;
      poStatus?: PurchaseCalendarPoStatus;
      markAllItemsOrdered?: boolean;
    }
  ): Promise<{ event: PurchaseCalendarEvent; urgentCount: number }> {
    const data = await apiJson<{ success: boolean; event: PurchaseCalendarEvent; urgentCount: number }>(
      `/api/purchase-calendar/events/${encodeURIComponent(eventId)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload)
      }
    );
    notifyCalendarSubscribers(Number(data.urgentCount || 0));
    return data;
  },

  async deleteEvent(eventId: string): Promise<{ urgentCount: number }> {
    const data = await apiJson<{ success: boolean; urgentCount: number }>(
      `/api/purchase-calendar/events/${encodeURIComponent(eventId)}`,
      {
        method: 'DELETE'
      }
    );
    notifyCalendarSubscribers(Number(data.urgentCount || 0));
    return data;
  },

  async addItemToEvent(
    eventId: string,
    payload: {
      itemName: string;
      specification?: string;
      targetQty?: string;
      supplierName?: string;
    }
  ): Promise<{ item: PurchaseCalendarItem; eventPoStatus: PurchaseCalendarPoStatus; urgentCount: number }> {
    const data = await apiJson<{
      success: boolean;
      item: PurchaseCalendarItem;
      eventPoStatus: PurchaseCalendarPoStatus;
      urgentCount: number;
    }>(`/api/purchase-calendar/events/${encodeURIComponent(eventId)}/items`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    notifyCalendarSubscribers(Number(data.urgentCount || 0));
    return data;
  },

  async toggleItemOrdered(
    itemId: string,
    isOrdered?: boolean
  ): Promise<{ item: PurchaseCalendarItem; eventPoStatus: PurchaseCalendarPoStatus; urgentCount: number }> {
    const data = await apiJson<{
      success: boolean;
      item: PurchaseCalendarItem;
      eventPoStatus: PurchaseCalendarPoStatus;
      urgentCount: number;
    }>(`/api/purchase-calendar/items/${encodeURIComponent(itemId)}/toggle`, {
      method: 'PATCH',
      body: JSON.stringify(isOrdered === undefined ? {} : { isOrdered })
    });
    notifyCalendarSubscribers(Number(data.urgentCount || 0));
    return data;
  },

  async deleteItem(itemId: string): Promise<{ eventPoStatus: PurchaseCalendarPoStatus; urgentCount: number }> {
    const data = await apiJson<{
      success: boolean;
      eventPoStatus: PurchaseCalendarPoStatus;
      urgentCount: number;
    }>(`/api/purchase-calendar/items/${encodeURIComponent(itemId)}`, {
      method: 'DELETE'
    });
    notifyCalendarSubscribers(Number(data.urgentCount || 0));
    return data;
  },

  async seedTemplate(): Promise<{ insertedEvents: number; insertedItems: number; urgentCount: number }> {
    const data = await apiJson<{
      success: boolean;
      insertedEvents: number;
      insertedItems: number;
      urgentCount: number;
    }>('/api/purchase-calendar/seed-template', {
      method: 'POST'
    });
    notifyCalendarSubscribers(Number(data.urgentCount || 0));
    return data;
  }
};
