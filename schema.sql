-- ====================================================================
-- HOSTINGER MYSQL ENTERPRISE LOGISTICS & OPERATIONAL DATABASE SCHEMA
-- For PT Anugrah Kemasan Kreatif (PT AKK Logistics Banyuwangi DC)
-- Engine: MySQL / MariaDB (Importable via Hostinger phpMyAdmin)
-- ====================================================================

-- NON-DESTRUCTIVE: this file never DROPs or TRUNCATEs application tables.
SET FOREIGN_KEY_CHECKS = 0;

-- 1. USERS & PROFILES (Authentication & Role Based Access Control)
CREATE TABLE IF NOT EXISTS `users` (
  `id` VARCHAR(64) NOT NULL PRIMARY KEY,
  `email` VARCHAR(191) NOT NULL UNIQUE,
  `password_hash` VARCHAR(255) NOT NULL,
  `full_name` VARCHAR(255) NOT NULL,
  `role` VARCHAR(50) NOT NULL DEFAULT 'unassigned',
  `department` VARCHAR(100) DEFAULT 'Logistics Operations',
  `phone` VARCHAR(50) NULL,
  `status` VARCHAR(20) DEFAULT 'pending',
  `approved_at` DATETIME NULL,
  `approved_by` VARCHAR(191) NULL,
  `notes` TEXT NULL,
  `permissions_json` JSON NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. FLEETS (Armada Kendaraan Operasional)
CREATE TABLE IF NOT EXISTS `fleets` (
  `id` VARCHAR(64) NOT NULL PRIMARY KEY,
  `plate_number` VARCHAR(30) NOT NULL UNIQUE,
  `vehicle_type` VARCHAR(100) NOT NULL, -- 'Pick Up Box', 'Engkel STD', 'Engkel Long', 'Double STD'
  `tonnage_capacity` DECIMAL(5,2) NOT NULL DEFAULT 0.00, -- metric tons
  `current_tonnage` DECIMAL(5,2) DEFAULT 0.00,
  `status` ENUM('available', 'on-duty', 'maintenance') DEFAULT 'available',
  `gps_imei` VARCHAR(100) NULL,
  `fuel_level_percent` INT DEFAULT 100,
  `odometer_km` INT DEFAULT 0,
  `year` INT DEFAULT 2024,
  `last_maintenance` DATE NULL,
  `payload_json` JSON NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. CREWS (Supir dan Helper / Kernet)
CREATE TABLE IF NOT EXISTS `crews` (
  `id` VARCHAR(64) NOT NULL PRIMARY KEY,
  `name` VARCHAR(191) NOT NULL,
  `phone` VARCHAR(50) NOT NULL,
  `role` VARCHAR(50) NOT NULL, -- 'Driver Utama', 'Driver Cadangan', 'Kernet / Helper'
  `license_number` VARCHAR(100) NOT NULL,
  `license_type` VARCHAR(50) NOT NULL, -- 'SIM B2 Umum', 'SIM B1 Umum', 'SIM A'
  `status` ENUM('available', 'on-duty', 'off') DEFAULT 'available',
  `trips_completed` INT DEFAULT 0,
  `rating` DECIMAL(3,2) DEFAULT 5.00,
  `payload_json` JSON NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. STORES (Toko Retail & Outlet Pelanggan)
CREATE TABLE IF NOT EXISTS `stores` (
  `id` VARCHAR(64) NOT NULL PRIMARY KEY,
  `store_code` VARCHAR(50) NOT NULL UNIQUE,
  `store_name` VARCHAR(191) NOT NULL,
  `island` VARCHAR(100) NOT NULL, -- 'Jawa', 'Bali & Nusa Tenggara', 'Sumatera', etc.
  `province` VARCHAR(100) NOT NULL,
  `city` VARCHAR(100) NOT NULL,
  `address` TEXT NOT NULL,
  `latitude` DECIMAL(10, 8) NOT NULL,
  `longitude` DECIMAL(11, 8) NOT NULL,
  `contact_person` VARCHAR(100) NOT NULL,
  `phone` VARCHAR(50) NOT NULL,
  `delivery_window` VARCHAR(50) DEFAULT '08:00 - 17:00',
  `store_category` VARCHAR(50) DEFAULT 'Supermarket',
  `payload_json` JSON NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. SCHEDULES (Jadwal Pengiriman & Penugasan Logistik)
CREATE TABLE IF NOT EXISTS `schedules` (
  `id` VARCHAR(64) NOT NULL PRIMARY KEY,
  `tracking_number` VARCHAR(100) NOT NULL UNIQUE,
  `origin_name` VARCHAR(191) DEFAULT 'Gudang Pusat Banyuwangi DC',
  `origin_latitude` DECIMAL(10, 8) DEFAULT -8.19060000,
  `origin_longitude` DECIMAL(11, 8) DEFAULT 114.37080000,
  `store_id` VARCHAR(64) NULL,
  `fleet_id` VARCHAR(64) NULL,
  `crew_id` VARCHAR(64) NULL,
  `crew_helper_id` VARCHAR(64) NULL,
  `crew_helper2_id` VARCHAR(64) NULL,
  `status` VARCHAR(30) DEFAULT 'scheduled',
  `departure_date` DATETIME NOT NULL,
  `estimated_arrival` DATETIME NOT NULL,
  `actual_arrival` DATETIME NULL,
  `cargo_description` TEXT NOT NULL,
  `cargo_weight_ton` DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  `is_inter_island` TINYINT(1) DEFAULT 0,
  `ferry_booking_code` VARCHAR(100) NULL,
  `transit_port` VARCHAR(100) NULL,
  `notes` TEXT NULL,
  `payload_json` JSON NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON DELETE SET NULL,
  FOREIGN KEY (`fleet_id`) REFERENCES `fleets`(`id`) ON DELETE SET NULL,
  FOREIGN KEY (`crew_id`) REFERENCES `crews`(`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. TRACKING_LOGS (Historis GPS & Tracking Operations)
CREATE TABLE IF NOT EXISTS `tracking_logs` (
  `id` VARCHAR(64) NOT NULL PRIMARY KEY,
  `schedule_id` VARCHAR(64) NOT NULL,
  `timestamp` DATETIME NOT NULL,
  `latitude` DECIMAL(10, 8) NOT NULL,
  `longitude` DECIMAL(11, 8) NOT NULL,
  `speed` DECIMAL(5, 2) DEFAULT 0.00,
  `engine_status` ENUM('RUNNING', 'STOP', 'IDLE') DEFAULT 'IDLE',
  `location_name` VARCHAR(255) NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (`schedule_id`) REFERENCES `schedules`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. DATABRIDGE_SYNC_LOGS (Google Sheets & External API Sync Audit)
CREATE TABLE IF NOT EXISTS `databridge_sync_logs` (
  `id` VARCHAR(64) NOT NULL PRIMARY KEY,
  `timestamp` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `status` ENUM('success', 'warning', 'error', 'in_progress') DEFAULT 'success',
  `source_type` VARCHAR(100) DEFAULT 'google_sheets_api',
  `sheet_name` VARCHAR(100) NULL,
  `stores_count` INT DEFAULT 0,
  `schedules_count` INT DEFAULT 0,
  `fleets_count` INT DEFAULT 0,
  `crews_count` INT DEFAULT 0,
  `details` JSON NULL,
  `message` TEXT NULL,
  `duration_ms` INT DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. SPARE_PARTS (Inventaris & Stok Bengkel)
CREATE TABLE IF NOT EXISTS `spare_parts` (
  `id` VARCHAR(64) NOT NULL PRIMARY KEY,
  `code` VARCHAR(50) NOT NULL UNIQUE,
  `name` VARCHAR(191) NOT NULL,
  `category` VARCHAR(100) NOT NULL,
  `stock` INT DEFAULT 0,
  `min_stock` INT DEFAULT 5,
  `unit_price` DECIMAL(12,2) DEFAULT 0.00,
  `supplier` VARCHAR(191) NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. FUEL_LOGS (Pencatatan Klaim BBM & Efisiensi)
CREATE TABLE IF NOT EXISTS `fuel_logs` (
  `id` VARCHAR(64) NOT NULL PRIMARY KEY,
  `fleet_id` VARCHAR(64) NOT NULL,
  `driver_name` VARCHAR(191) NOT NULL,
  `fuel_liters` DECIMAL(8,2) NOT NULL,
  `cost_rupiah` DECIMAL(12,2) NOT NULL,
  `odometer_km` INT NOT NULL,
  `spbu_location` VARCHAR(191) NOT NULL,
  `logged_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (`fleet_id`) REFERENCES `fleets`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;


-- 10. APP_STATE (Snapshot JSON persisten untuk data kompleks UI seperti jadwal mingguan)
CREATE TABLE IF NOT EXISTS `app_state` (
  `state_key` VARCHAR(100) NOT NULL PRIMARY KEY,
  `state_json` JSON NOT NULL,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 11. ATTENDANCE (Presensi driver/helper)
CREATE TABLE IF NOT EXISTS `attendance` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `crew_id` VARCHAR(64) NOT NULL,
  `date` DATE NOT NULL,
  `status` VARCHAR(30) NOT NULL DEFAULT 'present',
  `reason` TEXT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX `idx_attendance_crew_date` (`crew_id`, `date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ====================================================================
-- SAFE UPGRADE FOR AN EARLIER HOSTINGER SCHEMA (NO DROP / NO TRUNCATE)
-- ====================================================================
-- Hostinger Web/Cloud uses MariaDB, which supports ADD COLUMN IF NOT EXISTS.
ALTER TABLE `users` MODIFY COLUMN `role` VARCHAR(50) NOT NULL DEFAULT 'unassigned';
ALTER TABLE `users` MODIFY COLUMN `status` VARCHAR(20) NOT NULL DEFAULT 'pending';
ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `approved_at` DATETIME NULL AFTER `status`;
ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `approved_by` VARCHAR(191) NULL AFTER `approved_at`;
ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `notes` TEXT NULL AFTER `approved_by`;
ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `permissions_json` JSON NULL AFTER `notes`;

ALTER TABLE `fleets` ADD COLUMN IF NOT EXISTS `payload_json` JSON NULL AFTER `last_maintenance`;
ALTER TABLE `crews` ADD COLUMN IF NOT EXISTS `payload_json` JSON NULL AFTER `rating`;
ALTER TABLE `stores` ADD COLUMN IF NOT EXISTS `payload_json` JSON NULL AFTER `store_category`;
ALTER TABLE `schedules` MODIFY COLUMN `status` VARCHAR(30) NOT NULL DEFAULT 'scheduled';
ALTER TABLE `schedules` ADD COLUMN IF NOT EXISTS `crew_helper_id` VARCHAR(64) NULL AFTER `crew_id`;
ALTER TABLE `schedules` ADD COLUMN IF NOT EXISTS `crew_helper2_id` VARCHAR(64) NULL AFTER `crew_helper_id`;
ALTER TABLE `schedules` ADD COLUMN IF NOT EXISTS `payload_json` JSON NULL AFTER `notes`;

-- ====================================================================
-- BOOTSTRAP USER POLICY (TANPA SEED DATA OPERASIONAL)
-- ====================================================================

-- USERS TIDAK DI-SEED DENGAN PASSWORD DEFAULT.
-- Database existing tetap dipertahankan. Untuk database baru, aplikasi membuat Super Admin awal
-- hanya jika BOOTSTRAP_ADMIN_EMAIL + BOOTSTRAP_ADMIN_PASSWORD diisi pada Environment Variables Hostinger.
-- Setelah login pertama berhasil, hapus BOOTSTRAP_ADMIN_PASSWORD dari Environment Variables.

-- ====================================================================
-- PRODUCTION DATA POLICY
-- ====================================================================
-- Tidak ada seed Armada, Crew, Toko, atau Jadwal pada schema produksi.
-- Data operasional harus berasal dari input/import yang benar di aplikasi.
-- Ini mencegah data contoh/demo tampil seolah-olah data nyata setelah deploy.
-- Super Admin pertama tetap dibuat oleh server melalui BOOTSTRAP_ADMIN_* ENV.


-- ====================================================================
-- RELATIONAL TABLES: MAPPING NAMA SALES & VALIDASI FAKTUR PENGIRIMAN
-- ====================================================================
CREATE TABLE IF NOT EXISTS `sales_mappings` (
  `id` VARCHAR(64) NOT NULL,
  `user_id` VARCHAR(64) NOT NULL,
  `user_full_name` VARCHAR(150) NOT NULL,
  `user_phone` VARCHAR(40) NULL,
  `master_sales_name_1` VARCHAR(150) NOT NULL,
  `master_sales_name_2` VARCHAR(150) NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_sales_mappings_user` (`user_id`),
  INDEX `idx_sales_mappings_m1` (`master_sales_name_1`),
  INDEX `idx_sales_mappings_m2` (`master_sales_name_2`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `invoice_validations` (
  `id` VARCHAR(64) NOT NULL,
  `no_invoice` VARCHAR(64) NOT NULL,
  `invoice_date` DATE NULL,
  `delivery_date` DATE NOT NULL,
  `customer_name` VARCHAR(200) NOT NULL,
  `area_name` VARCHAR(120) NULL,
  `payment_category` VARCHAR(20) NOT NULL DEFAULT 'TEMPO',
  `nominal_tagihan` DECIMAL(15,2) NOT NULL DEFAULT 0,
  `item_summary` TEXT NULL,
  `master_sales_name` VARCHAR(150) NOT NULL,
  `sales_user_id` VARCHAR(64) NULL,
  `sales_name` VARCHAR(150) NULL,
  `sales_whatsapp` VARCHAR(40) NULL,
  `validation_status` VARCHAR(40) NOT NULL DEFAULT 'Menunggu Validasi',
  `validated_by` VARCHAR(150) NULL,
  `validated_at` DATETIME NULL,
  `marketing_notes` TEXT NULL,
  `line_items_json` LONGTEXT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_invoice_validations_no` (`no_invoice`),
  INDEX `idx_inv_val_delivery` (`delivery_date`),
  INDEX `idx_inv_val_master_sales` (`master_sales_name`),
  INDEX `idx_inv_val_sales_user` (`sales_user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `invoice_validation_items` (
  `id` VARCHAR(64) NOT NULL,
  `invoice_id` VARCHAR(64) NOT NULL,
  `no_invoice` VARCHAR(64) NOT NULL,
  `keterangan_barang` VARCHAR(255) NOT NULL,
  `kts_faktur` DECIMAL(12,2) NOT NULL DEFAULT 1,
  `satuan` VARCHAR(24) NOT NULL DEFAULT 'PAK',
  `harga_satuan` DECIMAL(15,2) NOT NULL DEFAULT 0,
  `persen_diskon` DECIMAL(6,2) NOT NULL DEFAULT 0,
  `total_harga` DECIMAL(15,2) NOT NULL DEFAULT 0,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_inv_items_invoice` (`invoice_id`),
  INDEX `idx_inv_items_no` (`no_invoice`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `item_discrepancies` (
  `id` VARCHAR(160) NOT NULL,
  `report_date` DATE NOT NULL,
  `cabang_id` VARCHAR(64) NOT NULL DEFAULT 'cab-banyuwangi',
  `category` VARCHAR(40) NOT NULL,
  `driver_id` VARCHAR(64) NULL,
  `driver_name` VARCHAR(150) NULL,
  `helper_name` VARCHAR(150) NULL,
  `plate_number` VARCHAR(40) NULL,
  `fleet_initial_code` VARCHAR(40) NULL,
  `area_name` VARCHAR(160) NULL,
  `customer_outlet_name` VARCHAR(255) NULL,
  `invoice_number` VARCHAR(100) NULL,
  `issue_item_code` VARCHAR(100) NULL,
  `issue_item_name` VARCHAR(255) NULL,
  `issue_qty` VARCHAR(80) NULL,
  `issue_item_unit` VARCHAR(40) NULL,
  `notes` TEXT NULL,
  `status` VARCHAR(40) NOT NULL DEFAULT 'pending',
  `validation_decision` VARCHAR(40) NULL,
  `validation_note` TEXT NULL,
  `validated_by` VARCHAR(120) NULL,
  `validated_at` DATETIME NULL,
  `purchasing_validation_status` VARCHAR(50) NOT NULL DEFAULT 'pending',
  `purchasing_return_type` VARCHAR(50) NULL,
  `return_invoice_number` VARCHAR(100) NULL,
  `purchasing_validated_by` VARCHAR(120) NULL,
  `purchasing_validated_at` DATETIME NULL,
  `purchasing_notes` TEXT NULL,
  `payload_json` LONGTEXT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_item_disc_date_cat` (`report_date`, `category`),
  INDEX `idx_item_disc_status` (`status`),
  INDEX `idx_item_disc_purchasing` (`purchasing_validation_status`, `purchasing_return_type`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `unpaid_invoices` (
  `id` VARCHAR(128) NOT NULL,
  `period_month` VARCHAR(7) NOT NULL,
  `upload_date` DATE NOT NULL,
  `nama_kota` VARCHAR(120) NOT NULL DEFAULT '-',
  `nama_pelanggan` VARCHAR(200) NOT NULL,
  `no_faktur` VARCHAR(100) NOT NULL,
  `tgl_faktur` DATE NULL,
  `jatuh_tempo` DATE NULL,
  `nilai_faktur` DECIMAL(16,2) NOT NULL DEFAULT 0,
  `jumlah_retur` DECIMAL(16,2) NOT NULL DEFAULT 0,
  `terutang` DECIMAL(16,2) NOT NULL DEFAULT 0,
  `limit_pelanggan` DECIMAL(16,2) NOT NULL DEFAULT 0,
  `keterangan` TEXT NULL,
  `nama_penjual` VARCHAR(150) NOT NULL DEFAULT '-',
  `uploaded_by` VARCHAR(150) NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_unpaid_period_faktur` (`period_month`, `no_faktur`),
  INDEX `idx_unpaid_period_month` (`period_month`),
  INDEX `idx_unpaid_upload_date` (`upload_date`),
  INDEX `idx_unpaid_jatuh_tempo` (`jatuh_tempo`),
  INDEX `idx_unpaid_pelanggan` (`nama_pelanggan`),
  INDEX `idx_unpaid_kota_penjual` (`nama_kota`, `nama_penjual`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `overdue_receivables` (
  `id` VARCHAR(128) NOT NULL,
  `period_date` DATE NOT NULL,
  `period_month` VARCHAR(7) NOT NULL,
  `nama_pelanggan` VARCHAR(200) NOT NULL,
  `no_faktur` VARCHAR(100) NOT NULL,
  `tgl_faktur` DATE NULL,
  `net_days` INT NOT NULL DEFAULT 0,
  `net_category` VARCHAR(32) NOT NULL DEFAULT 'C.O.D.',
  `jatuh_tempo` DATE NULL,
  `total_faktur` DECIMAL(16,2) NOT NULL DEFAULT 0,
  `jumlah_pembayaran` DECIMAL(16,2) NOT NULL DEFAULT 0,
  `tgl_terima_payment` DATE NULL,
  `umur_jt_hari` INT NOT NULL DEFAULT 0,
  `status_faktur` VARCHAR(32) NOT NULL DEFAULT 'SESUAI',
  `uploaded_by` VARCHAR(150) NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_overdue_period_faktur` (`period_month`, `no_faktur`),
  INDEX `idx_overdue_period` (`period_date`, `period_month`),
  INDEX `idx_overdue_pelanggan` (`nama_pelanggan`),
  INDEX `idx_overdue_status_net` (`status_faktur`, `net_category`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;
