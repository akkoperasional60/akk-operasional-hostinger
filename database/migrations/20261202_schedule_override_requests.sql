-- AKK V71 one-active-trip override approval audit
-- Run against akk60_operasionalbwi. Backend also provisions these tables lazily.
CREATE TABLE IF NOT EXISTS schedule_override_requests (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  schedule_id VARCHAR(128) NOT NULL,
  crew_id VARCHAR(128) NOT NULL,
  crew_name VARCHAR(190) NOT NULL,
  crew_role VARCHAR(64) NOT NULL,
  active_schedule_id VARCHAR(128) NULL,
  reason VARCHAR(500) NOT NULL,
  status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
  approved_by_id VARCHAR(128) NULL,
  approved_by_name VARCHAR(190) NULL,
  approved_by_role VARCHAR(64) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  approved_at TIMESTAMP NULL DEFAULT NULL,
  INDEX idx_override_lookup (schedule_id, crew_id, status),
  INDEX idx_override_status (status, created_at),
  INDEX idx_override_crew (crew_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS schedule_override_audit_logs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  request_id BIGINT UNSIGNED NOT NULL,
  action ENUM('requested','approved','rejected') NOT NULL,
  actor_id VARCHAR(128) NOT NULL,
  actor_name VARCHAR(190) NOT NULL,
  actor_role VARCHAR(64) NOT NULL,
  details VARCHAR(500) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_override_audit_request (request_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
