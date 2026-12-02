# V71 Override — Izin Ambil Kiriman

## Perubahan
- `server/crewClaims.ts`: API pengajuan, daftar permintaan, keputusan approve/reject, pencatatan approver, dan audit log.
- `scripts/apply_crew_lock_v71.mjs`: validasi V71 tetap berada dalam transaksi claim; pengecualian hanya berlaku jika ada approval untuk pasangan `schedule_id + crew_id` yang sama.
- `src/components/crew/crewApi.ts`: API status/pengajuan/keputusan serta pengecekan approval sebelum claim.
- `src/components/crew/CrewFieldApp.tsx`: panel pengajuan alasan singkat pada portal kru saat masih memiliki kiriman aktif.
- `src/components/ScheduleManagement.tsx`: panel persetujuan khusus Super Admin/SPV Logistik; pembatasan cabang diperiksa lagi oleh backend.
- `database/migrations/20261202_schedule_override_requests.sql`: DDL tabel permintaan dan audit.

## Database
Jalankan migration SQL pada database `akk60_operasionalbwi`. Backend juga menjalankan `CREATE TABLE IF NOT EXISTS` secara lazy untuk kompatibilitas deployment bertahap.

## Keamanan
- Kru hanya dapat mengajukan permintaan untuk dirinya sendiri.
- Hanya role `super_admin` dan `spv_logistik` berstatus approved yang dapat melihat dan memutuskan permintaan.
- SPV dibatasi sesuai izin cabang; Super Admin dapat lintas cabang.
- Approval terikat pada `schedule_id` dan `crew_id`, tidak menjadi bypass global.
- Keputusan dan identitas approver dicatat di tabel permintaan dan `schedule_override_audit_logs`.

## Catatan komponen portal
Alur claim produksi pada source ini berada di `src/components/crew/CrewFieldApp.tsx` dan `crewApi.ts`, bukan di `DriverMobileView.tsx`. Karena itu UI pengajuan ditempatkan pada komponen yang benar-benar menjalankan alur pengambilan kiriman. `DriverMobileView.tsx` tidak diubah agar tidak membuat UI duplikat yang tidak terhubung ke endpoint claim.

## Validasi
`node scripts/apply_crew_v65.mjs` berhasil dan idempotent. `node --check` untuk kedua script patcher berhasil. `npm run build` belum dapat diselesaikan pada lingkungan pemeriksaan ini karena perintah `tsx` gagal dijalankan (`Permission denied`); dependency lokal `node_modules` tidak tersedia. Jalankan ulang `npm ci` lalu `npm run build` pada environment Node.js 24.x sebelum deploy.
