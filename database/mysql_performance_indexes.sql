-- ============================================================================
-- Skrip Composite Indexing MySQL (`akk60_operasionalbwi`)
-- PT Anugrah Kemasan Kreatif - Optimasi Query Daftar & Filter Tanggal/Cabang
-- ============================================================================

-- 1. Pastikan kolom tanggal & cabang tersedia untuk index cepat pada fuel_logs
ALTER TABLE fuel_logs
  ADD COLUMN IF NOT EXISTS log_date DATE NULL,
  ADD COLUMN IF NOT EXISTS cabang_id VARCHAR(64) NULL;

UPDATE fuel_logs
SET log_date = DATE(logged_at)
WHERE log_date IS NULL AND logged_at IS NOT NULL;

CREATE INDEX idx_date_branch ON fuel_logs (log_date, cabang_id);
CREATE INDEX idx_fuel_logged_at_fleet ON fuel_logs (logged_at, fleet_id);

-- 2. Composite index untuk schedules berdasarkan tanggal jadwal & cabang
ALTER TABLE schedules
  ADD COLUMN IF NOT EXISTS schedule_date DATE NULL,
  ADD COLUMN IF NOT EXISTS cabang_id VARCHAR(64) NULL;

UPDATE schedules
SET schedule_date = DATE(departure_date)
WHERE schedule_date IS NULL AND departure_date IS NOT NULL;

CREATE INDEX idx_schedule_date ON schedules (schedule_date, cabang_id);
CREATE INDEX idx_schedules_dep_status ON schedules (departure_date, status);

-- 3. Composite index untuk attendance berdasarkan tanggal & cabang
ALTER TABLE attendance
  ADD COLUMN IF NOT EXISTS cabang_id VARCHAR(64) NULL;

CREATE INDEX idx_attendance_date_branch ON attendance (date, cabang_id);

-- 4. Composite index untuk biaya perawatan & servis armada
ALTER TABLE fleet_maintenance_costs
  ADD COLUMN IF NOT EXISTS cabang_id VARCHAR(64) NULL;

CREATE INDEX idx_fmc_date_branch ON fleet_maintenance_costs (service_date, cabang_id);

-- 5. Composite index untuk validasi faktur & perjalanan GPS
CREATE INDEX idx_invoice_val_date_status ON invoice_validations (delivery_tomorrow_date, validation_status);
CREATE INDEX idx_gps_trips_date_branch ON gps_live_trips (trip_date, branch_id, status);
