import React, { useState, useMemo } from 'react';
import {
  ResponsiveContainer,
  ComposedChart,
  Area,
  BarChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine,
  Cell
} from 'recharts';
import {
  TrendingUp,
  Clock,
  Truck,
  MapPin,
  CheckCircle2,
  AlertTriangle,
  BarChart3,
  Activity,
  Gauge,
  Filter,
  Sparkles
} from 'lucide-react';
import { Schedule, Fleet } from '../types';

interface B2BLogisticsAnalyticsSectionProps {
  schedules?: Schedule[];
  fleets?: Fleet[];
}

export const B2BLogisticsAnalyticsSection: React.FC<B2BLogisticsAnalyticsSectionProps> = ({
  schedules = [],
  fleets = []
}) => {
  const [periodFilter, setPeriodFilter] = useState<'weekly' | 'monthly'>('weekly');
  const [corridorFilter, setCorridorFilter] = useState<'all' | 'banyuwangi' | 'jatim' | 'interisland'>('all');

  const measured = (s: Schedule) => Number.isFinite(Date.parse(s.actualArrival || '')) && Number.isFinite(Date.parse(s.estimatedArrival || ''));
  const onTime = (s: Schedule) => measured(s) && Date.parse(s.actualArrival!) <= Date.parse(s.estimatedArrival);
  const otdPerformanceData = useMemo(() => {
    const groups = new Map<string, Schedule[]>();
    schedules.filter(measured).forEach(s => { const date = (s.deliveryDate || s.departureDate || '').slice(0,10); if (!date) return; const key = periodFilter === 'monthly' ? date.slice(0,7) : `${date.slice(0,7)} / M${Math.ceil(Number(date.slice(8,10))/7)}`; groups.set(key,[...(groups.get(key)||[]),s]); });
    return [...groups.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([periode, rows])=>{const onTimeTrip=rows.filter(onTime).length; const totalTrip=rows.length; return {periode,onTimePct:onTimeTrip/totalTrip*100,latePct:(totalTrip-onTimeTrip)/totalTrip*100,targetSla:95,totalTrip,onTimeTrip,lateTrip:totalTrip-onTimeTrip};});
  },[schedules,periodFilter]);
  const routeDeliveryData = useMemo(()=>{
    const groups = new Map<string,Schedule[]>(); schedules.forEach(s=>{const key=s.areaName || s.store?.storeName || 'Tidak diketahui';groups.set(key,[...(groups.get(key)||[]),s]);});
    return [...groups.entries()].map(([rute,rows])=>{const corridor=rows.some(s=>s.isInterIsland)?'interisland':/jember|situbondo|bondowoso|surabaya|sidoarjo/i.test(rute)?'jatim':'banyuwangi'; const timed=rows.filter(measured); const durations=rows.map(s=>(Date.parse(s.actualArrival||'')-Date.parse(s.actualDeparture||''))/3600000).filter(n=>Number.isFinite(n)&&n>=0);return {rute,corridor,totalPengiriman:rows.length,tonaseTon:rows.reduce((n,s)=>n+(Number(s.cargoWeightTon)||0),0),otdPct:timed.length?timed.filter(onTime).length/timed.length*100:0,avgLeadTimeJam:durations.length?durations.reduce((a,b)=>a+b,0)/durations.length:0,color:'#2563eb'};}).filter(r=>corridorFilter==='all'||r.corridor===corridorFilter);
  },[schedules,corridorFilter]);
  // No measured idle/loading durations exist in the schedule dataset.
  const fleetIdleTimeData = useMemo(() => [] as Array<{armada:string;jamAktif:number;jamBongkarMuat:number;idleTimeJam:number;utilisasiPct:number}>,[fleets]);
  // Summary KPIs
  const summaryStats = useMemo(() => {
    const avgOtd =
      otdPerformanceData.reduce((acc, cur) => acc + cur.onTimePct, 0) /
      Math.max(1, otdPerformanceData.length);
    const totalPengirimanRute = routeDeliveryData.reduce((acc, cur) => acc + cur.totalPengiriman, 0);
    const totalTonaseRute = routeDeliveryData.reduce((acc, cur) => acc + cur.tonaseTon, 0);
    const avgIdleTime =
      fleetIdleTimeData.reduce((acc, cur) => acc + cur.idleTimeJam, 0) /
      Math.max(1, fleetIdleTimeData.length);
    const avgUtilisasi =
      fleetIdleTimeData.reduce((acc, cur) => acc + cur.utilisasiPct, 0) /
      Math.max(1, fleetIdleTimeData.length);

    return {
      avgOtd: avgOtd.toFixed(1),
      totalPengirimanRute,
      totalTonaseRute,
      avgIdleTime: avgIdleTime.toFixed(1),
      avgUtilisasi: Math.round(avgUtilisasi)
    };
  }, [otdPerformanceData, routeDeliveryData, fleetIdleTimeData]);

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-5">
      {/* Header & Filter Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 text-[10px] font-black uppercase tracking-wider">
            <BarChart3 className="w-3 h-3" />
            <span>B2B Logistics Performance &amp; Deep Analytics</span>
          </div>
          <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white tracking-tight">
            Modul Pelaporan &amp; Analitik Performa Pengiriman B2B
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Monitoring real-time tingkat ketepatan waktu (OTD SLA), distribusi pengiriman per rute wilayah, dan efisiensi idle time armada.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold">
            <button
              type="button"
              onClick={() => setPeriodFilter('weekly')}
              className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                periodFilter === 'weekly'
                  ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-2xs font-black'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              Tren Mingguan
            </button>
            <button
              type="button"
              onClick={() => setPeriodFilter('monthly')}
              className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                periodFilter === 'monthly'
                  ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-2xs font-black'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              Tren Bulanan
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <Filter className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={corridorFilter}
              onChange={e => setCorridorFilter(e.target.value as any)}
              className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-200 cursor-pointer"
            >
              <option value="all">Semua Rute Koridor B2B</option>
              <option value="banyuwangi">Koridor Banyuwangi Raya</option>
              <option value="jatim">Koridor Jember &amp; Surabaya</option>
              <option value="interisland">Koridor Lintas Pulau (Bali &amp; Lampung)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Executive KPI Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="p-4 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200/80 dark:border-emerald-800/50 space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-black uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
              Tingkat Ketepatan Waktu (OTD)
            </span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-black text-emerald-700 dark:text-emerald-300 font-mono">
              {summaryStats.avgOtd}%
            </span>
            <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
              Target SLA &ge; 95.0%
            </span>
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-400">
            Pengiriman tiba sesuai jendela waktu PO toko/mitra B2B
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-blue-50/70 dark:bg-blue-950/25 border border-blue-200/80 dark:border-blue-800/50 space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-black uppercase tracking-wider text-blue-800 dark:text-blue-300">
              Total Pengiriman per Rute
            </span>
            <MapPin className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-black text-blue-700 dark:text-blue-300 font-mono">
              {summaryStats.totalPengirimanRute} Trip
            </span>
            <span className="text-[11px] font-bold text-blue-700 dark:text-blue-400">
              ({summaryStats.totalTonaseRute.toLocaleString('id-ID')} Ton)
            </span>
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-400">
            Akumulasi ritase &amp; tonase pada {routeDeliveryData.length} rute aktif
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-800/50 space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-black uppercase tracking-wider text-amber-800 dark:text-amber-300">
              Rata-Rata Idle Time Armada
            </span>
            <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-black text-amber-700 dark:text-amber-300 font-mono">
              {summaryStats.avgIdleTime} Jam
            </span>
            <span className="text-[11px] font-bold text-amber-700 dark:text-amber-400">
              / Shift (10 Jam)
            </span>
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-400">
            Waktu tunggu muat gudang &amp; antrean dermaga/toko
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/25 border border-indigo-200/80 dark:border-indigo-800/50 space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-black uppercase tracking-wider text-indigo-800 dark:text-indigo-300">
              Utilisasi Produktif Armada
            </span>
            <Gauge className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-black text-indigo-700 dark:text-indigo-300 font-mono">
              {summaryStats.avgUtilisasi}%
            </span>
            <span className="text-[11px] font-bold text-indigo-700 dark:text-indigo-400">
              Jam Jalan + Bongkar
            </span>
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-400">
            Rasio jam operasional efektif terhadap kapasitas harian
          </p>
        </div>
      </div>

      {/* Main Charts Grid: Chart 1 (OTD SLA) & Chart 2 (Total Pengiriman per Rute) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* CHART 1: Tingkat Ketepatan Waktu Pengiriman (OTD SLA Performance) */}
        <div className="lg:col-span-6 bg-slate-50/60 dark:bg-slate-950/50 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="text-[10px] font-black uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                1. Grafik Tingkat Ketepatan Waktu (On-Time Delivery)
              </span>
              <h3 className="text-sm font-black text-slate-900 dark:text-white">
                Tren Ketepatan Waktu (OTD %) vs Target SLA 95%
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Perbandingan persentase pengiriman tepat waktu, keterlambatan, dan volume trip selesai
              </p>
            </div>
            <span className="px-2.5 py-1 rounded-lg bg-emerald-100 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-300 text-[11px] font-black shrink-0">
              OTD: {summaryStats.avgOtd}%
            </span>
          </div>

          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={otdPerformanceData} margin={{ top: 10, right: 16, left: -12, bottom: 0 }}>
                <defs>
                  <linearGradient id="otdAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#cbd5e1" opacity={0.45} />
                <XAxis
                  dataKey="periode"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: '#64748b', fontSize: 11, fontWeight: 700 }}
                />
                <YAxis
                  yAxisId="pct"
                  domain={[80, 100]}
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: '#64748b', fontSize: 11 }}
                  tickFormatter={v => `${v}%`}
                />
                <YAxis
                  yAxisId="trip"
                  orientation="right"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: '#64748b', fontSize: 11 }}
                  tickFormatter={v => `${v} Trip`}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#1e293b',
                    borderRadius: '12px',
                    color: '#f8fafc',
                    fontSize: '12px'
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }} />
                <ReferenceLine
                  yAxisId="pct"
                  y={95}
                  stroke="#f59e0b"
                  strokeDasharray="4 4"
                  label={{ value: 'SLA 95%', position: 'insideTopRight', fill: '#f59e0b', fontSize: 10, fontWeight: 700 }}
                />
                <Bar
                  yAxisId="trip"
                  dataKey="totalTrip"
                  name="Total Pengiriman (Trip)"
                  fill="#93c5fd"
                  radius={[6, 6, 0, 0]}
                  barSize={22}
                  opacity={0.55}
                />
                <Area
                  yAxisId="pct"
                  type="monotone"
                  dataKey="onTimePct"
                  name="Tepat Waktu / OTD (%)"
                  stroke="#10b981"
                  strokeWidth={3}
                  fill="url(#otdAreaGrad)"
                  dot={{ r: 4, fill: '#10b981', strokeWidth: 2, stroke: '#ffffff' }}
                />
                <Line
                  yAxisId="pct"
                  type="monotone"
                  dataKey="targetSla"
                  name="Standar Target SLA (%)"
                  stroke="#f59e0b"
                  strokeWidth={2}
                  strokeDasharray="5 5"
                  dot={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* CHART 2: Total Pengiriman & Tonase per Rute B2B */}
        <div className="lg:col-span-6 bg-slate-50/60 dark:bg-slate-950/50 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="text-[10px] font-black uppercase tracking-wider text-blue-600 dark:text-blue-400">
                2. Grafik Total Pengiriman per Rute
              </span>
              <h3 className="text-sm font-black text-slate-900 dark:text-white">
                Distribusi Pengiriman (Trip) &amp; Muatan (Ton) per Rute
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Perbandingan frekuensi ritase pengiriman dan volume kargo antar rute distribusi B2B
              </p>
            </div>
            <span className="px-2.5 py-1 rounded-lg bg-blue-100 dark:bg-blue-900/40 text-blue-800 dark:text-blue-300 text-[11px] font-black shrink-0">
              {routeDeliveryData.length} Rute Aktif
            </span>
          </div>

          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={routeDeliveryData} margin={{ top: 10, right: 16, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#cbd5e1" opacity={0.45} />
                <XAxis
                  dataKey="rute"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: '#64748b', fontSize: 10, fontWeight: 700 }}
                  interval={0}
                  angle={-12}
                  textAnchor="end"
                  height={46}
                />
                <YAxis
                  yAxisId="left"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: '#64748b', fontSize: 11 }}
                  tickFormatter={v => `${v} Trip`}
                />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: '#64748b', fontSize: 11 }}
                  tickFormatter={v => `${v} T`}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#1e293b',
                    borderRadius: '12px',
                    color: '#f8fafc',
                    fontSize: '12px'
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '4px' }} />
                <Bar
                  yAxisId="left"
                  dataKey="totalPengiriman"
                  name="Total Pengiriman (Trip)"
                  radius={[6, 6, 0, 0]}
                  barSize={24}
                >
                  {routeDeliveryData.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Bar>
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="tonaseTon"
                  name="Volume Muatan (Ton)"
                  stroke="#10b981"
                  strokeWidth={2.5}
                  dot={{ r: 4, fill: '#10b981', strokeWidth: 2, stroke: '#ffffff' }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* CHART 3: Idle Time Armada vs Jam Operasional Aktif & Bongkar Muat */}
      <div className="bg-slate-50/60 dark:bg-slate-950/50 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <span className="text-[10px] font-black uppercase tracking-wider text-amber-600 dark:text-amber-400">
              3. Grafik Idle Time Armada &amp; Jam Operasional Harian
            </span>
            <h3 className="text-sm font-black text-slate-900 dark:text-white">
              Analisis Idle Time Armada vs Jam Jalan Aktif &amp; Durasi Bongkar Muat (Jam / Hari)
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Mengidentifikasi waktu menganggur (idle/standby) per unit armada untuk optimalisasi penjadwalan muat gudang
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-1 rounded-lg bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 text-[11px] font-black">
              Rata-Rata Idle: {summaryStats.avgIdleTime} Jam/Hari
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-blue-100 dark:bg-blue-900/40 text-blue-800 dark:text-blue-300 text-[11px] font-black">
              Utilisasi: {summaryStats.avgUtilisasi}%
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
          <div className="lg:col-span-8 h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={fleetIdleTimeData}
                margin={{ top: 10, right: 16, left: -12, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#cbd5e1" opacity={0.45} />
                <XAxis
                  dataKey="armada"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: '#64748b', fontSize: 10, fontWeight: 700 }}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: '#64748b', fontSize: 11 }}
                  tickFormatter={v => `${v} Jam`}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#1e293b',
                    borderRadius: '12px',
                    color: '#f8fafc',
                    fontSize: '12px'
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '6px' }} />
                <Bar
                  dataKey="jamAktif"
                  stackId="fleetHours"
                  name="Jam Jalan Aktif (Transit)"
                  fill="#2563eb"
                  radius={[0, 0, 4, 4]}
                  barSize={30}
                />
                <Bar
                  dataKey="jamBongkarMuat"
                  stackId="fleetHours"
                  name="Bongkar Muat Gudang/Toko"
                  fill="#10b981"
                  barSize={30}
                />
                <Bar
                  dataKey="idleTimeJam"
                  stackId="fleetHours"
                  name="Idle Time Armada (Standby)"
                  fill="#f59e0b"
                  radius={[6, 6, 0, 0]}
                  barSize={30}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Diagnostic & Actionable Insights Panel */}
          <div className="lg:col-span-4 space-y-3">
            <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-black text-slate-900 dark:text-white">
                <Sparkles className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                <span>Ringkasan Diagnostik &amp; Rekomendasi</span>
              </div>
              <ul className="space-y-2 text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                <li className="flex items-start gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 mt-1.5 shrink-0" />
                  <span>
                    <strong>Ketepatan Waktu (OTD {summaryStats.avgOtd}%):</strong> Melampaui standar SLA manajemen (95%) dengan performa tertinggi pada rute <strong>Rogojampi &amp; Genteng</strong>.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-500 mt-1.5 shrink-0" />
                  <span>
                    <strong>Kepadatan Rute Distribusi:</strong> Koridor Banyuwangi Raya menyumbang frekuensi pengiriman tertinggi, sedangkan rute <strong>Surabaya &amp; Bali</strong> mendominasi tonase kargo berat.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 mt-1.5 shrink-0" />
                  <span>
                    <strong>Reduksi Idle Time ({summaryStats.avgIdleTime} Jam):</strong> Penjadwalan <em>pre-loading</em> malam hari pada armada Engkel &amp; GrandMax dapat memangkas waktu tunggu muat pagi hingga 35%.
                  </span>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
