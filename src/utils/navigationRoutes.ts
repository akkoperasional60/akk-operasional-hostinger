import type { NavTab } from '../components/Sidebar';

export const TAB_TO_PATH: Record<NavTab, string> = {
  dashboard: '/dashboard',
  operational_dashboard: '/dashboard-logistik',
  schedules: '/jadwal-pengiriman',
  portal_validation: '/validasi-portal',
  integrated_validation: '/validasi-rute-form',
  fleets: '/armada',
  spareparts: '/sparepart',
  maintenance_costs: '/biaya-servis-armada',
  fuel_efficiency: '/efisiensi-bbm',
  km_recap: '/rekap-km',
  crew_history: '/kru-pengiriman',
  fleet_forms: '/formulir-armada',
  driver_portal: '/portal-driver',
  driver_reports: '/laporan-driver',
  analytics_reports: '/analitik-armada',
  sales_dashboard: '/dashboard-admin-penjualan',
  sales_activities: '/aktivitas-sales',
  sales_schedules: '/jadwal-admin',
  sales_loading_duration: '/durasi-muat',
  sales_invoice_so: '/input-faktur-so',
  sales_form_kirim: '/form-kirim',
  sales_rfid_scanner: '/aplikasi-scan-foto-muat',
  sales_muat_validation: '/validasi-muat-retur',
  sales_skill_matrix: '/skill-matrix-sales',
  sales_jobdesk: '/jobdesk-sales',
  sales_kpi: '/kpi-sales',
  sales_kpi_individual: '/kpi-individu-sales',
  sales_kpi_fines: '/akumulasi-denda',
  sales_kpi_nusantara: '/persentase-kiriman',
  sales_kpi_omset: '/omset-sales',
  customer_map: '/jaringan-toko',
  purchasing_dashboard: '/dashboard-pembelian',
  purchasing_stock_overview: '/kalender-event-po',
  purchasing_stock_forecast: '/prediksi-kebutuhan-stok',
  purchasing_stok_opname: '/stok-opname-pembelian',
  purchasing_kartu_stok: '/kartu-stok-pembelian',
  purchasing_muat_validation: '/pembelian-validasi-retur',
  hr_dashboard: '/hr-dashboard',
  ga_security: '/ga',
  ga_hk: '/housekeeping',
  ga_aset: '/manajemen-aset',
  training_videos: '/training-development',
  training_karyawan: '/training-karyawan',
  finance_overview: '/dashboard-finance',
  finance_dashboard: '/finance-dashboard',
  finance_customer_mapping: '/mapping-master-pelanggan',
  finance_validasi_form_kirim: '/validasi-form-kirim',
  finance_billing_app: '/aplikasi-penagihan-pelanggan',
  finance_unpaid_invoices: '/faktur-belum-lunas',
  finance_overdue_receivables: '/umur-piutang-pelanggan',
  warehouse_dashboard: '/wms-dashboard',
  warehouse_inventory: '/database-barang',
  warehouse_inbound: '/inbound-gudang',
  warehouse_outbound: '/outbound-gudang',
  warehouse_scanner: '/database-barang',
  warehouse_slotting: '/denah-rak-slotting',
  warehouse_opname: '/opname-gudang',
  warehouse_retur_muat: '/gudang-retur-muat',
  warehouse_cubication: '/kubikasi-barang',
  warehouse_fleet_cubication: '/simulasi-box-muatan-armada',
  marketing_online: '/marketing-online',
  marketing_offline: '/marketing-offline',
  marketing_to_vo_ro: '/prosentase-to-vo-ro',
  marketing_invoice_validation: '/validasi-faktur-marketing',
  marketing_sales_mapping: '/mapping-nama-sales',
  marketing_billing_app: '/aplikasi-penagihan-marketing',
  activity_log: '/log-aktivitas',
  branches: '/master-cabang',
  users: '/manajemen-user',
  e2e_testing: '/pengujian-e2e',
  architecture: '/skema-sql',
};

const PATH_TO_TAB: Record<string, NavTab> = {
  '/dashboard': 'dashboard',
  '/dashboard-eksekutif': 'dashboard',
  '/dashboard-logistik': 'operational_dashboard',
  '/dashboard-operasional': 'operational_dashboard',
  '/operational_dashboard': 'operational_dashboard',
  '/operasional': 'operational_dashboard',
  '/jadwal-pengiriman': 'schedules',
  '/schedules': 'schedules',
  '/validasi-portal': 'portal_validation',
  '/portal_validation': 'portal_validation',
  '/validasi-rute-form': 'integrated_validation',
  '/integrated_validation': 'integrated_validation',
  '/live-trips': 'operational_dashboard',
  '/live_trips': 'operational_dashboard',
  '/armada': 'fleets',
  '/fleets': 'fleets',
  '/sparepart': 'spareparts',
  '/spareparts': 'spareparts',
  '/biaya-servis-armada': 'maintenance_costs',
  '/biaya-servis': 'maintenance_costs',
  '/maintenance_costs': 'maintenance_costs',
  '/efisiensi-bbm': 'fuel_efficiency',
  '/fuel_efficiency': 'fuel_efficiency',
  '/rekap-km': 'km_recap',
  '/rekap_km': 'km_recap',
  '/km_recap': 'km_recap',
  '/kru-pengiriman': 'crew_history',
  '/riwayat-pengiriman': 'crew_history',
  '/crew_history': 'crew_history',
  '/evaluasi-jalur-gps': 'integrated_validation',
  '/evaluasi-muat': 'integrated_validation',
  '/tracking_eval': 'integrated_validation',
  '/formulir-armada': 'fleet_forms',
  '/fleet_forms': 'fleet_forms',
  '/portal-driver': 'driver_portal',
  '/driver_portal': 'driver_portal',
  '/driver': 'driver_portal',
  '/laporan-driver': 'driver_reports',
  '/driver_reports': 'driver_reports',
  '/analitik-armada': 'analytics_reports',
  '/analytics_reports': 'analytics_reports',
  '/dashboard-admin-penjualan': 'sales_dashboard',
  '/sales-dashboard': 'sales_dashboard',
  '/sales_dashboard': 'sales_dashboard',
  '/aktivitas-sales': 'sales_activities',
  '/sales_activities': 'sales_activities',
  '/jadwal-admin': 'sales_schedules',
  '/jadwal-penugasan-admin': 'sales_schedules',
  '/jadwal-sales': 'sales_schedules',
  '/sales_schedules': 'sales_schedules',
  '/durasi-muat': 'sales_loading_duration',
  '/sales_loading_duration': 'sales_loading_duration',
  '/input-faktur-so': 'sales_invoice_so',
  '/sales_invoice_so': 'sales_invoice_so',
  '/form-kirim': 'sales_form_kirim',
  '/sales_form_kirim': 'sales_form_kirim',
  '/aplikasi-scan-foto-muat': 'sales_rfid_scanner',
  '/aplikasi-rfid-muat': 'sales_rfid_scanner',
  '/sales_rfid_scanner': 'sales_rfid_scanner',
  '/validasi-muat-retur': 'sales_muat_validation',
  '/validasi-retur-muat': 'sales_muat_validation',
  '/sales_muat_validation': 'sales_muat_validation',
  '/skill-matrix-sales': 'sales_skill_matrix',
  '/sales_skill_matrix': 'sales_skill_matrix',
  '/jobdesk-sales': 'sales_jobdesk',
  '/sales_jobdesk': 'sales_jobdesk',
  '/kpi-sales': 'sales_kpi',
  '/sales_kpi': 'sales_kpi',
  '/kpi-individu-sales': 'sales_kpi_individual',
  '/sales_kpi_individual': 'sales_kpi_individual',
  '/akumulasi-denda': 'sales_kpi_fines',
  '/denda-checker': 'sales_kpi_fines',
  '/sales_kpi_fines': 'sales_kpi_fines',
  '/persentase-kiriman': 'sales_kpi_nusantara',
  '/kiriman-nusantara': 'sales_kpi_nusantara',
  '/sales_kpi_nusantara': 'sales_kpi_nusantara',
  '/omset-sales': 'sales_kpi_omset',
  '/sales_kpi_omset': 'sales_kpi_omset',
  '/jaringan-toko': 'customer_map',
  '/customer_map': 'customer_map',
  '/dashboard-pembelian': 'purchasing_dashboard',
  '/purchasing_dashboard': 'purchasing_dashboard',
  '/kalender-event-po': 'purchasing_stock_overview',
  '/ringkasan-stok-bahan': 'purchasing_stock_overview',
  '/analisa-stok': 'purchasing_stock_overview',
  '/purchasing_stock_overview': 'purchasing_stock_overview',
  '/prediksi-kebutuhan-stok': 'purchasing_stock_forecast',
  '/prediksi-stok': 'purchasing_stock_forecast',
  '/purchasing_stock_forecast': 'purchasing_stock_forecast',
  '/stok-opname-pembelian': 'purchasing_stok_opname',
  '/purchasing_stok_opname': 'purchasing_stok_opname',
  '/kartu-stok-pembelian': 'purchasing_kartu_stok',
  '/kartu-stok': 'purchasing_kartu_stok',
  '/purchasing_kartu_stok': 'purchasing_kartu_stok',
  '/pembelian-validasi-retur': 'purchasing_muat_validation',
  '/purchasing_muat_validation': 'purchasing_muat_validation',
  '/hr-dashboard': 'hr_dashboard',
  '/hr_dashboard': 'hr_dashboard',
  '/ga': 'ga_security',
  '/security': 'ga_security',
  '/ga_security': 'ga_security',
  '/housekeeping': 'ga_hk',
  '/ga_hk': 'ga_hk',
  '/manajemen-aset': 'ga_aset',
  '/ga_aset': 'ga_aset',
  '/training-development': 'training_videos',
  '/video-training': 'training_videos',
  '/training_videos': 'training_videos',
  '/training-karyawan': 'training_karyawan',
  '/training_karyawan': 'training_karyawan',
  '/dashboard-finance': 'finance_overview',
  '/finance-overview': 'finance_overview',
  '/finance_overview': 'finance_overview',
  '/finance-dashboard': 'finance_dashboard',
  '/finance_dashboard': 'finance_dashboard',
  '/tagihan-pelanggan': 'finance_dashboard',
  '/mapping-master-pelanggan': 'finance_customer_mapping',
  '/finance_customer_mapping': 'finance_customer_mapping',
  '/validasi-form-kirim': 'finance_validasi_form_kirim',
  '/finance_validasi_form_kirim': 'finance_validasi_form_kirim',
  '/aplikasi-penagihan-pelanggan': 'finance_billing_app',
  '/finance_billing_app': 'finance_billing_app',
  '/faktur-belum-lunas': 'finance_unpaid_invoices',
  '/finance_unpaid_invoices': 'finance_unpaid_invoices',
  '/umur-piutang-pelanggan': 'finance_overdue_receivables',
  '/piutang-macet': 'finance_overdue_receivables',
  '/finance_overdue_receivables': 'finance_overdue_receivables',
  '/wms-dashboard': 'warehouse_dashboard',
  '/warehouse_dashboard': 'warehouse_dashboard',
  '/database-barang': 'warehouse_scanner',
  '/wms-database-barang': 'warehouse_scanner',
  '/wms-inventaris': 'warehouse_inventory',
  '/warehouse_inventory': 'warehouse_inventory',
  '/inbound-gudang': 'warehouse_inbound',
  '/wms-inbound': 'warehouse_inbound',
  '/warehouse_inbound': 'warehouse_inbound',
  '/outbound-gudang': 'warehouse_outbound',
  '/wms-outbound': 'warehouse_outbound',
  '/warehouse_outbound': 'warehouse_outbound',
  '/wms-scanner': 'warehouse_scanner',
  '/warehouse_scanner': 'warehouse_scanner',
  '/denah-rak-slotting': 'warehouse_slotting',
  '/wms-slotting': 'warehouse_slotting',
  '/warehouse_slotting': 'warehouse_slotting',
  '/opname-gudang': 'warehouse_opname',
  '/wms-opname': 'warehouse_opname',
  '/warehouse_opname': 'warehouse_opname',
  '/gudang-retur-muat': 'warehouse_retur_muat',
  '/warehouse_retur_muat': 'warehouse_retur_muat',
  '/kubikasi-barang': 'warehouse_cubication',
  '/wms-kubikasi-barang': 'warehouse_cubication',
  '/warehouse_cubication': 'warehouse_cubication',
  '/simulasi-box-muatan-armada': 'warehouse_fleet_cubication',
  '/simulasi-kubikasi-armada': 'warehouse_fleet_cubication',
  '/wms-simulasi-kubikasi-armada': 'warehouse_fleet_cubication',
  '/warehouse_fleet_cubication': 'warehouse_fleet_cubication',
  '/marketing-online': 'marketing_online',
  '/marketing_online': 'marketing_online',
  '/marketing-offline': 'marketing_offline',
  '/marketing_offline': 'marketing_offline',
  '/prosentase-to-vo-ro': 'marketing_to_vo_ro',
  '/marketing_to_vo_ro': 'marketing_to_vo_ro',
  '/validasi-faktur-marketing': 'marketing_invoice_validation',
  '/marketing_invoice_validation': 'marketing_invoice_validation',
  '/mapping-nama-sales': 'marketing_sales_mapping',
  '/marketing_sales_mapping': 'marketing_sales_mapping',
  '/aplikasi-penagihan-marketing': 'marketing_billing_app',
  '/marketing_billing_app': 'marketing_billing_app',
  '/log-aktivitas': 'activity_log',
  '/activity_log': 'activity_log',
  '/master-cabang': 'branches',
  '/cabang': 'branches',
  '/branches': 'branches',
  '/manajemen-user': 'users',
  '/manajemen-pengguna': 'users',
  '/users': 'users',
  '/pengujian-e2e': 'e2e_testing',
  '/e2e_testing': 'e2e_testing',
  '/skema-sql': 'architecture',
  '/architecture': 'architecture',
};

export function getTabPath(tab: NavTab): string {
  return TAB_TO_PATH[tab] || '/dashboard';
}

export function normalizePathname(pathname: string): string {
  const trimmed = String(pathname || '/').trim().toLowerCase();
  if (!trimmed || trimmed === '/') return '/';
  return trimmed.endsWith('/') ? trimmed.slice(0, -1) : trimmed;
}

export function resolveTabFromUrl(locationObj: Location = window.location): {
  tab: NavTab | null;
  isLoginPath: boolean;
} {
  const normalizedPath = normalizePathname(locationObj.pathname);
  if (normalizedPath === '/login' || normalizedPath === '/masuk') {
    return { tab: null, isLoginPath: true };
  }

  if (PATH_TO_TAB[normalizedPath]) {
    return { tab: PATH_TO_TAB[normalizedPath], isLoginPath: false };
  }

  const params = new URLSearchParams(locationObj.search);
  const queryTab = (params.get('tab') || '').trim().toLowerCase();
  if (queryTab) {
    if (PATH_TO_TAB[`/${queryTab}`]) {
      return { tab: PATH_TO_TAB[`/${queryTab}`], isLoginPath: false };
    }
    if ((queryTab as NavTab) in TAB_TO_PATH) {
      return { tab: queryTab as NavTab, isLoginPath: false };
    }
  }

  const hashTab = locationObj.hash.replace(/^#\/?/, '').trim().toLowerCase();
  if (hashTab) {
    if (hashTab === 'login') return { tab: null, isLoginPath: true };
    if (PATH_TO_TAB[`/${hashTab}`]) {
      return { tab: PATH_TO_TAB[`/${hashTab}`], isLoginPath: false };
    }
    if ((hashTab as NavTab) in TAB_TO_PATH) {
      return { tab: hashTab as NavTab, isLoginPath: false };
    }
  }

  return { tab: null, isLoginPath: false };
}

export const LOGISTICS_PORTAL_ONLY_ROLES = new Set(['driver', 'crew_helper', 'spv_logistik']);

export const LOGISTICS_PORTAL_TABS = new Set<string>([
  'driver_portal',
  'schedules',
  'driver_reports',
  'portal_validation',
  'km_recap'
]);

export function isLogisticsIsolatedRole(role?: string | null): boolean {
  return LOGISTICS_PORTAL_ONLY_ROLES.has(String(role || '').trim().toLowerCase());
}

export function isLogisticsIsolatedTab(tab?: string | null): boolean {
  return Boolean(tab && LOGISTICS_PORTAL_TABS.has(String(tab).trim().toLowerCase()));
}

export function isLogisticsIsolatedRoute(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const resolved = resolveTabFromUrl(window.location);
    if (resolved?.tab && isLogisticsIsolatedTab(resolved.tab)) return true;
    const path = normalizePathname(window.location.pathname);
    return path === '/portal-driver' || path === '/driver_portal' || path === '/driver';
  } catch {
    return false;
  }
}

export function readCachedUserRoleFast(): string {
  if (typeof window === 'undefined') return '';
  try {
    const raw =
      (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('akk_current_user_v1') : null) ||
      (typeof localStorage !== 'undefined' ? localStorage.getItem('akk_current_user_v1') : null);
    if (!raw) return '';
    const parsed = JSON.parse(raw);
    return String(parsed?.role || '').trim().toLowerCase();
  } catch {
    return '';
  }
}

export function shouldIsolateLogisticsStartup(): boolean {
  if (typeof window === 'undefined') return false;
  if (isLogisticsIsolatedRoute()) return true;
  const cachedRole = readCachedUserRoleFast();
  return isLogisticsIsolatedRole(cachedRole);
}

