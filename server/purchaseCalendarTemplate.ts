export interface PurchaseCalendarTemplateItemSeed {
  slug: string;
  itemName: string;
  specification?: string;
  targetQty?: string;
  supplierName?: string;
}

export interface PurchaseCalendarTemplateEventSeed {
  id: string;
  title: string;
  startDate: string;
  endDate: string;
  category: string;
  notes: string;
  items: PurchaseCalendarTemplateItemSeed[];
}

const getTodayWibParts = (): { year: number; month: number } => {
  try {
    const iso = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });
    const [y, m] = iso.split('-').map(Number);
    if (Number.isFinite(y) && Number.isFinite(m)) return { year: y, month: m };
  } catch {}
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
};

export function buildPurchaseCalendarTemplateEvents(baseCycleYear?: number): PurchaseCalendarTemplateEventSeed[] {
  const { year: todayYear, month: todayMonth } = getTodayWibParts();

  const resolveMonthYear = (targetMonth: number): number => {
    if (typeof baseCycleYear === 'number' && Number.isFinite(baseCycleYear)) {
      return baseCycleYear;
    }
    return targetMonth < todayMonth ? todayYear + 1 : todayYear;
  };

  const pad = (n: number) => String(n).padStart(2, '0');
  const fmt = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

  const marY = resolveMonthYear(3);
  const aprY = resolveMonthYear(4);
  const mayY = resolveMonthYear(5);
  const junY = resolveMonthYear(6);
  const julY = resolveMonthYear(7);
  const augY = resolveMonthYear(8);
  const sepY = resolveMonthYear(9);
  const octY = resolveMonthYear(10);
  const novY = resolveMonthYear(11);
  const decY = resolveMonthYear(12);

  return [
    {
      id: `pce-tpl-${decY}-natal`,
      title: 'Natal & Musim Hujan',
      startDate: fmt(decY, 12, 20),
      endDate: fmt(decY, 12, 26),
      category: 'Hari Raya',
      notes: "Persiapan Sya'ban, Natal, dan musim hujan Desember.",
      items: [
        { slug: 'tas-kain-natal', itemName: 'Tas Kain Natal' },
        { slug: 'dos-parcel', itemName: 'Dos Parcel' },
        { slug: 'toples-panen-raya', itemName: 'Toples Panen Raya' },
        { slug: 'toples-pet', itemName: 'Toples PET' },
        { slug: 'mika-tp-tabung', itemName: 'Mika TP Tabung' }
      ]
    },
    {
      id: `pce-tpl-${decY}-tahun-baru`,
      title: 'Tahun Baru',
      startDate: fmt(decY, 12, 28),
      endDate: fmt(decY + 1, 1, 1),
      category: 'Akhir Tahun',
      notes: 'Lonjakan kebutuhan bakar-bakar, grill, dan kemasan akhir tahun.',
      items: [
        { slug: 'foam-box-ikan', itemName: 'Foam Box', specification: 'utk ikan' },
        { slug: 'tusuk-sate', itemName: 'Tusuk Sate' },
        { slug: 'kresek-28-hitam', itemName: 'Kresek 28 Hitam' },
        { slug: 'kompor-portable-nx', itemName: 'Kompor Portable', specification: 'NX' },
        { slug: 'wajan-grill-nx', itemName: 'Wajan Grill', specification: 'NX' }
      ]
    },
    {
      id: `pce-tpl-${marY}-ramadhan-idul-fitri`,
      title: 'Ramadhan & Idul Fitri',
      startDate: fmt(marY, 3, 1),
      endDate: fmt(marY, 3, 15),
      category: 'Hari Raya & Puasa',
      notes: 'Maret (Ramadhan, Syawal, Nyepi, Idul Fitri, Paskah). Order supplier H-3 bulan.',
      items: [
        { slug: 'dos-parcel-lebaran', itemName: 'Dos Parcel Lebaran' },
        { slug: 'tas-kain-lebaran', itemName: 'Tas Kain Lebaran' },
        { slug: 'amplop-lebaran', itemName: 'Amplop Lebaran' },
        { slug: 'paper-bowl', itemName: 'Paper Bowl' },
        { slug: 'cup-plastik', itemName: 'Cup Plastik' },
        { slug: 'pp-spirit-tbl', itemName: 'PP Spirit TBL', specification: 'uk. Lbr 18, 22, 25' },
        { slug: 'pp-mika-rol', itemName: 'PP Mika Rol' },
        { slug: 'kotak-mika-takjil', itemName: 'Kotak Mika', specification: 'untuk takjil' },
        { slug: 'kresek-goodway', itemName: 'Kresek', specification: 'uk. 10, 15, 24, 28', supplierName: 'GOODWAY PT' },
        { slug: 'alat-makan', itemName: 'Alat Makan', specification: 'sendok, garpu, sumpit' },
        { slug: 'bahan-kue', itemName: 'Bahan Kue' },
        { slug: 'essence', itemName: 'Essence' },
        { slug: 'kertas-nasi', itemName: 'Kertas Nasi' },
        { slug: 'paper-lunch-box', itemName: 'Paper Lunch Box' },
        { slug: 'thinwall', itemName: 'Thinwall' },
        { slug: 'toples-panen-raya-jaguar', itemName: 'Toples Panen Raya & Jaguar' },
        { slug: 'toples-pet', itemName: 'Toples PET' },
        { slug: 'mika-tp-tabung', itemName: 'Mika TP Tabung' },
        { slug: 'pp-stpouch-baja', itemName: 'PP Stpouch Baja' },
        { slug: 'mika-rol', itemName: 'Mika Rol' },
        { slug: 'karpet', itemName: 'Karpet' },
        { slug: 'sedotan', itemName: 'Sedotan' },
        { slug: 'botol', itemName: 'Botol' },
        { slug: 'opp-linting-parcel', itemName: 'Opp Linting & Opp', specification: 'utk parcel' },
        { slug: 'paper-belt', itemName: 'Paper Belt' },
        { slug: 'tali-ketupat', itemName: 'Tali', specification: 'utk ketupat/lepet' }
      ]
    },
    {
      id: `pce-tpl-${marY}-syawal-hajatan`,
      title: 'Syawal (Musim Hajatan)',
      startDate: fmt(marY, 3, 16),
      endDate: fmt(marY, 3, 31),
      category: 'Hajatan & Syawal',
      notes: 'Persiapan kemasan hajatan, hantaran, dan sovenir bulan Syawal.',
      items: [
        { slug: 'cup-plastik-aqua-oz', itemName: 'Cup Plastik', specification: 'aqua & oz' },
        { slug: 'dos-nasi-kue', itemName: 'Dos Nasi & Kue' },
        { slug: 'kotak-mika', itemName: 'Kotak Mika' },
        { slug: 'wakul-waskom', itemName: 'Wakul & Waskom' },
        { slug: 'kertas-nasi', itemName: 'Kertas Nasi' },
        { slug: 'kresek', itemName: 'Kresek' },
        { slug: 'hd-tas-sovenir', itemName: 'HD Tas', specification: 'utk sovenir' },
        { slug: 'tas-kain-sovenir', itemName: 'Tas Kain', specification: 'utk sovenir' },
        { slug: 'tas-kertas-sovenir', itemName: 'Tas Kertas', specification: 'utk sovenir' }
      ]
    },
    {
      id: `pce-tpl-${aprY}-musim-haji`,
      title: 'Syawal, Dzulkaidah & Musim Haji',
      startDate: fmt(aprY, 4, 5),
      endDate: fmt(aprY, 4, 20),
      category: 'Musim Haji',
      notes: 'Kebutuhan tas kain & tas kertas untuk jamaah haji serta oleh-oleh.',
      items: [
        { slug: 'tas-kain', itemName: 'Tas Kain', specification: 'Musim Haji' },
        { slug: 'tas-kertas', itemName: 'Tas Kertas', specification: 'Musim Haji' }
      ]
    },
    {
      id: `pce-tpl-${aprY}-musim-kemarau`,
      title: 'Musim Kemarau (April)',
      startDate: fmt(aprY, 4, 21),
      endDate: fmt(aprY, 4, 30),
      category: 'Musim Kemarau',
      notes: 'Kenaikan permintaan cup plastik minuman dingin di awal kemarau.',
      items: [{ slug: 'cup-plastik', itemName: 'Cup Plastik' }]
    },
    {
      id: `pce-tpl-${mayY}-idul-adha`,
      title: 'Idul Adha & Waisak',
      startDate: fmt(mayY, 5, 14),
      endDate: fmt(mayY, 5, 20),
      category: 'Hari Raya',
      notes: 'Mei (Dzulhijjah, Idul Adha, Waisak, Musim Kemarau).',
      items: [
        { slug: 'tusuk-sate', itemName: 'Tusuk Sate' },
        { slug: 'kresek-24-28', itemName: 'Kresek', specification: '24, 28 hit dan pt dof' },
        { slug: 'thinwall-qurban', itemName: 'Thinwall', specification: 'bowl 300ml, rect, sq' }
      ]
    },
    {
      id: `pce-tpl-${mayY}-dzulhijjah-hajatan`,
      title: 'Dzulhijjah (Musim Hajatan)',
      startDate: fmt(mayY, 5, 21),
      endDate: fmt(mayY, 5, 31),
      category: 'Hajatan',
      notes: 'Kebutuhan hajatan & sovenir bulan Dzulhijjah.',
      items: [
        { slug: 'cup-plastik-aqua-oz', itemName: 'Cup Plastik', specification: 'aqua & oz' },
        { slug: 'dos-nasi-kue', itemName: 'Dos Nasi & Kue' },
        { slug: 'kotak-mika', itemName: 'Kotak Mika' },
        { slug: 'wakul-waskom', itemName: 'Wakul & Waskom' },
        { slug: 'kertas-nasi', itemName: 'Kertas Nasi' },
        { slug: 'kresek', itemName: 'Kresek' },
        { slug: 'hd-tas-sovenir', itemName: 'HD Tas', specification: 'utk sovenir' },
        { slug: 'tas-kain-sovenir', itemName: 'Tas Kain', specification: 'utk sovenir' },
        { slug: 'tas-kertas-sovenir', itemName: 'Tas Kertas', specification: 'utk sovenir' }
      ]
    },
    {
      id: `pce-tpl-${junY}-suro`,
      title: 'Suro / Tahun Baru Islam',
      startDate: fmt(junY, 6, 6),
      endDate: fmt(junY, 6, 15),
      category: 'Keagamaan & Musiman',
      notes: 'Juni (Muharram/Suro, Tahun Baru Islam, Musim Kemarau).',
      items: [
        { slug: 'foam-tf-2-3', itemName: 'Foam TF 2 & 3' },
        { slug: 'kertas-nasi', itemName: 'Kertas Nasi' }
      ]
    },
    {
      id: `pce-tpl-${julY}-tahun-ajaran-baru`,
      title: 'Tahun Ajaran Baru',
      startDate: fmt(julY, 7, 5),
      endDate: fmt(julY, 7, 20),
      category: 'Pendidikan',
      notes: 'Juli (Safar, Tahun Ajaran Baru sekolah & perkantoran).',
      items: [
        { slug: 'buku-tulis', itemName: 'Buku Tulis' },
        { slug: 'atk-stationary', itemName: 'ATK & Stationary' },
        { slug: 'meja-lipat-nx', itemName: 'Meja Lipat', specification: 'NX' }
      ]
    },
    {
      id: `pce-tpl-${augY}-kemerdekaan`,
      title: 'Hari Kemerdekaan RI',
      startDate: fmt(augY, 8, 10),
      endDate: fmt(augY, 8, 18),
      category: 'Hari Nasional',
      notes: 'Agustus (Hari Kemerdekaan RI & Musim Puncak Kemarau).',
      items: [
        { slug: 'bendera-plastik', itemName: 'Bendera Plastik mr/pt' },
        { slug: 'balon-merah-putih', itemName: 'Balon Merah dan Putih' },
        { slug: 'elektronik-hadiah', itemName: 'Elektronik', specification: 'untuk hadiah agustusan' }
      ]
    },
    {
      id: `pce-tpl-${augY}-maulid-nabi`,
      title: 'Maulid Nabi (Hajatan Agustus)',
      startDate: fmt(augY, 8, 19),
      endDate: fmt(augY, 8, 31),
      category: 'Hajatan & Keagamaan',
      notes: 'Agustus (Maulid Nabi & puncak musim hajatan).',
      items: [
        { slug: 'cup-plastik-aqua-oz', itemName: 'Cup Plastik', specification: 'aqua & oz' },
        { slug: 'dos-nasi-kue', itemName: 'Dos Nasi & Kue' },
        { slug: 'kotak-mika', itemName: 'Kotak Mika' },
        { slug: 'wakul-waskom', itemName: 'Wakul & Waskom' },
        { slug: 'kertas-nasi', itemName: 'Kertas Nasi' },
        { slug: 'kresek', itemName: 'Kresek' },
        { slug: 'hd-tas-sovenir', itemName: 'HD Tas', specification: 'utk sovenir' },
        { slug: 'tas-kain-sovenir', itemName: 'Tas Kain', specification: 'utk sovenir' },
        { slug: 'tas-kertas-sovenir', itemName: 'Tas Kertas', specification: 'utk sovenir' },
        { slug: 'opp-lem', itemName: 'opp lem' }
      ]
    },
    {
      id: `pce-tpl-${sepY}-bada-mulud`,
      title: "Maulid Nabi & Ba'da Mulud (Hajatan)",
      startDate: fmt(sepY, 9, 1),
      endDate: fmt(sepY, 9, 20),
      category: 'Hajatan & Keagamaan',
      notes: "September (Rabiul Awal/Mulud, Ba'da Mulud).",
      items: [
        { slug: 'cup-plastik-aqua-oz', itemName: 'Cup Plastik', specification: 'aqua & oz' },
        { slug: 'dos-nasi-kue', itemName: 'Dos Nasi & Kue' },
        { slug: 'kotak-mika', itemName: 'Kotak Mika' },
        { slug: 'wakul-waskom', itemName: 'Wakul & Waskom' },
        { slug: 'kertas-nasi', itemName: 'Kertas Nasi' },
        { slug: 'kresek', itemName: 'Kresek' },
        { slug: 'hd-tas-sovenir', itemName: 'HD Tas', specification: 'utk sovenir' },
        { slug: 'tas-kain-sovenir', itemName: 'Tas Kain', specification: 'utk sovenir' },
        { slug: 'tas-kertas-sovenir', itemName: 'Tas Kertas', specification: 'utk sovenir' },
        { slug: 'opp-lem', itemName: 'opp lem' }
      ]
    },
    {
      id: `pce-tpl-${octY}-musim-hujan`,
      title: 'Musim Hujan (Oktober)',
      startDate: fmt(octY, 10, 1),
      endDate: fmt(octY, 10, 31),
      category: 'Musim Hujan',
      notes: 'Oktober — Antisipasi permintaan perlengkapan hujan.',
      items: [
        { slug: 'jas-hujan', itemName: 'Jas Hujan' },
        { slug: 'payung', itemName: 'Payung' },
        { slug: 'terpal', itemName: 'Terpal' }
      ]
    },
    {
      id: `pce-tpl-${novY}-musim-hujan`,
      title: 'Musim Hujan (November)',
      startDate: fmt(novY, 11, 1),
      endDate: fmt(novY, 11, 30),
      category: 'Musim Hujan',
      notes: 'November — Puncak permintaan perlengkapan musim hujan.',
      items: [
        { slug: 'jas-hujan', itemName: 'Jas Hujan' },
        { slug: 'payung', itemName: 'Payung' },
        { slug: 'terpal', itemName: 'Terpal' }
      ]
    }
  ];
}
