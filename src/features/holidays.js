'use strict';

const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatDateKey(year, month, day) {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function addDays(year, month, day, deltaDays) {
  const dt = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return {
    year: dt.getUTCFullYear(),
    month: dt.getUTCMonth() + 1,
    day: dt.getUTCDate(),
  };
}

/**
 * Anonymous Gregorian algorithm (Meeus/Jones/Butcher) for Easter Sunday.
 */
function computeGregorianEaster(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { month, day };
}

const FIXED_HOLIDAYS = [
  {
    id: 'new_year',
    month: 1,
    day: 1,
    postHourWib: 0,
    color: COLORS.GOLD,
    emoji: '🎆',
    name: (y) => `Tahun Baru Masehi ${y}`,
    greeting: (y) =>
      `Selamat Tahun Baru **${y}**! Semoga tahun ini penuh kesehatan, rezeki lancar, dan momen seru bareng di server ini.\n\n*Happy New Year ${y} — wishing everyone a great year ahead!*`,
  },
  {
    id: 'labor_day',
    month: 5,
    day: 1,
    postHourWib: 7,
    color: COLORS.BRAND,
    emoji: '🛠️',
    name: () => 'Hari Buruh Internasional',
    greeting: () =>
      'Selamat **Hari Buruh Internasional (May Day)**! Terima kasih untuk semua pekerja keras — jangan lupa istirahat dan jaga kesehatan hari ini.',
  },
  {
    id: 'pancasila',
    month: 6,
    day: 1,
    postHourWib: 7,
    color: COLORS.DANGER,
    emoji: '🇮🇩',
    name: () => 'Hari Lahir Pancasila',
    greeting: () =>
      'Selamat memperingati **Hari Lahir Pancasila**! Mari terus jaga kebersamaan, toleransi, dan semangat gotong royong.',
  },
  {
    id: 'independence',
    month: 8,
    day: 17,
    postHourWib: 7,
    color: COLORS.DANGER,
    emoji: '🇮🇩',
    name: (y) => `Hari Kemerdekaan RI (HUT RI ke-${y - 1945})`,
    greeting: (y) =>
      `Dirgahayu Republik Indonesia ke-**${y - 1945}**! Merdeka! Semoga Indonesia terus maju, damai, dan sejahtera.`,
  },
  {
    id: 'youth_pledge',
    month: 10,
    day: 28,
    postHourWib: 7,
    color: COLORS.BRAND,
    emoji: '🔥',
    name: () => 'Hari Sumpah Pemuda',
    greeting: () =>
      'Selamat **Hari Sumpah Pemuda**! Terus berkarya, saling dukung, dan bawa energi positif dari komunitas kita.',
  },
  {
    id: 'heroes_day',
    month: 11,
    day: 10,
    postHourWib: 7,
    color: COLORS.DANGER,
    emoji: '🎗️',
    name: () => 'Hari Pahlawan',
    greeting: () =>
      'Selamat memperingati **Hari Pahlawan**! Terima kasih atas jasa para pahlawan bangsa — mari lanjutkan semangat perjuangan mereka.',
  },
  {
    id: 'mothers_day',
    month: 12,
    day: 22,
    postHourWib: 7,
    color: COLORS.GOLD,
    emoji: '💐',
    name: () => 'Hari Ibu',
    greeting: () =>
      'Selamat **Hari Ibu**! Terima kasih untuk kasih sayang, doa, dan perjuangan tanpa henti dari seluruh ibu hebat di luar sana.',
  },
  {
    id: 'christmas',
    month: 12,
    day: 25,
    postHourWib: 7,
    color: COLORS.SUCCESS,
    emoji: '🎄',
    name: () => 'Hari Raya Natal',
    greeting: () =>
      'Selamat **Hari Raya Natal** bagi teman-teman yang merayakan! Semoga damai, sukacita, dan kehangatan menyertai kalian dan keluarga.\n\n*Merry Christmas!*',
  },
];

// Verified from SKB 3 Menteri (2027) and astronomical Hijri/Lunar estimates (2028-2029).
const MOVABLE_HOLIDAYS_BY_YEAR = {
  2027: [
    { id: 'isra_mikraj_1448', month: 1, day: 5, emoji: '🌙', name: 'Isra Mikraj Nabi Muhammad SAW 1448 H', greeting: 'Selamat memperingati **Isra Mikraj Nabi Muhammad SAW 1448 H** bagi yang merayakan. Semoga membawa keberkahan dan ketenangan hati.', color: COLORS.BRAND },
    { id: 'imlek', month: 2, day: 6, emoji: '🧧', name: 'Tahun Baru Imlek 2578 Kongzili', greeting: 'Selamat **Tahun Baru Imlek 2578 Kongzili**! *Gong Xi Fa Cai* — semoga sehat, sukses, dan penuh keberuntungan sepanjang tahun.', color: COLORS.DANGER },
    { id: 'nyepi', month: 3, day: 8, emoji: '🕯️', name: 'Hari Suci Nyepi (Tahun Baru Saka 1949)', greeting: 'Selamat **Hari Suci Nyepi, Tahun Baru Saka 1949** bagi umat Hindu yang merayakan. Semoga damai dan hening menyertai *Catur Brata Penyepian*.', color: COLORS.GOLD },
    { id: 'idul_fitri', month: 3, day: 10, emoji: '🌙', name: 'Hari Raya Idul Fitri 1448 H', greeting: 'Selamat **Hari Raya Idul Fitri 1448 H**! *Taqabbalallahu minna wa minkum*, mohon maaf lahir dan batin untuk semuanya.', color: COLORS.SUCCESS },
    { id: 'idul_adha', month: 5, day: 17, emoji: '🕌', name: 'Hari Raya Idul Adha 1448 H', greeting: 'Selamat **Hari Raya Idul Adha 1448 H** bagi umat Muslim yang merayakan. Semoga keberkahan dan semangat berbagi selalu terjaga.', color: COLORS.SUCCESS },
    { id: 'waisak', month: 5, day: 20, emoji: '🪷', name: 'Hari Raya Waisak 2571 BE', greeting: 'Selamat **Hari Raya Waisak 2571 BE** bagi umat Buddha yang merayakan. *Sabbe Satta Bhavantu Sukhitatta* — semoga semua makhluk berbahagia.', color: COLORS.GOLD },
    { id: 'tahun_baru_islam', month: 6, day: 6, emoji: '🌙', name: 'Tahun Baru Islam 1449 H (1 Muharam)', greeting: 'Selamat **Tahun Baru Islam 1449 H**! Semoga menjadi awal langkah yang lebih baik dan penuh berkah.', color: COLORS.SUCCESS },
    { id: 'maulid_nabi', month: 8, day: 15, emoji: '✨', name: 'Maulid Nabi Muhammad SAW 1449 H', greeting: 'Selamat memperingati **Maulid Nabi Muhammad SAW 1449 H** bagi yang merayakan. Semoga damai dan keteladanan selalu hadir dalam keseharian.', color: COLORS.SUCCESS },
    { id: 'isra_mikraj_1449', month: 12, day: 26, emoji: '🌙', name: 'Isra Mikraj Nabi Muhammad SAW 1449 H', greeting: 'Selamat memperingati **Isra Mikraj Nabi Muhammad SAW 1449 H** bagi yang merayakan. Semoga membawa keberkahan dan ketenangan hati.', color: COLORS.BRAND },
  ],
  2028: [
    { id: 'imlek', month: 1, day: 26, emoji: '🧧', name: 'Tahun Baru Imlek 2579 Kongzili', greeting: 'Selamat **Tahun Baru Imlek 2579 Kongzili**! *Gong Xi Fa Cai* — semoga sehat, sukses, dan penuh keberuntungan.', color: COLORS.DANGER },
    { id: 'idul_fitri', month: 2, day: 27, emoji: '🌙', name: 'Hari Raya Idul Fitri 1449 H', greeting: 'Selamat **Hari Raya Idul Fitri 1449 H**! *Taqabbalallahu minna wa minkum*, mohon maaf lahir dan batin.', color: COLORS.SUCCESS },
    { id: 'nyepi', month: 3, day: 26, emoji: '🕯️', name: 'Hari Suci Nyepi (Tahun Baru Saka 1950)', greeting: 'Selamat **Hari Suci Nyepi, Tahun Baru Saka 1950** bagi umat Hindu yang merayakan.', color: COLORS.GOLD },
    { id: 'idul_adha', month: 5, day: 5, emoji: '🕌', name: 'Hari Raya Idul Adha 1449 H', greeting: 'Selamat **Hari Raya Idul Adha 1449 H** bagi umat Muslim yang merayakan.', color: COLORS.SUCCESS },
    { id: 'waisak', month: 5, day: 9, emoji: '🪷', name: 'Hari Raya Waisak 2572 BE', greeting: 'Selamat **Hari Raya Waisak 2572 BE** bagi umat Buddha yang merayakan. *Sabbe Satta Bhavantu Sukhitatta*.', color: COLORS.GOLD },
    { id: 'tahun_baru_islam', month: 5, day: 25, emoji: '🌙', name: 'Tahun Baru Islam 1450 H (1 Muharam)', greeting: 'Selamat **Tahun Baru Islam 1450 H**! Semoga penuh berkah dan kebaikan.', color: COLORS.SUCCESS },
    { id: 'maulid_nabi', month: 8, day: 3, emoji: '✨', name: 'Maulid Nabi Muhammad SAW 1450 H', greeting: 'Selamat memperingati **Maulid Nabi Muhammad SAW 1450 H** bagi yang merayakan.', color: COLORS.SUCCESS },
    { id: 'isra_mikraj', month: 12, day: 14, emoji: '🌙', name: 'Isra Mikraj Nabi Muhammad SAW 1450 H', greeting: 'Selamat memperingati **Isra Mikraj Nabi Muhammad SAW 1450 H** bagi yang merayakan.', color: COLORS.BRAND },
  ],
  2029: [
    { id: 'imlek', month: 2, day: 13, emoji: '🧧', name: 'Tahun Baru Imlek 2580 Kongzili', greeting: 'Selamat **Tahun Baru Imlek 2580 Kongzili**! *Gong Xi Fa Cai* — semoga sehat dan sukses selalu.', color: COLORS.DANGER },
    { id: 'idul_fitri', month: 2, day: 14, emoji: '🌙', name: 'Hari Raya Idul Fitri 1450 H', greeting: 'Selamat **Hari Raya Idul Fitri 1450 H**! *Taqabbalallahu minna wa minkum*, mohon maaf lahir dan batin.', color: COLORS.SUCCESS },
    { id: 'nyepi', month: 3, day: 15, emoji: '🕯️', name: 'Hari Suci Nyepi (Tahun Baru Saka 1951)', greeting: 'Selamat **Hari Suci Nyepi, Tahun Baru Saka 1951** bagi umat Hindu yang merayakan.', color: COLORS.GOLD },
    { id: 'idul_adha', month: 4, day: 24, emoji: '🕌', name: 'Hari Raya Idul Adha 1450 H', greeting: 'Selamat **Hari Raya Idul Adha 1450 H** bagi umat Muslim yang merayakan.', color: COLORS.SUCCESS },
    { id: 'tahun_baru_islam', month: 5, day: 14, emoji: '🌙', name: 'Tahun Baru Islam 1451 H (1 Muharam)', greeting: 'Selamat **Tahun Baru Islam 1451 H**! Semoga penuh berkah dan kebaikan.', color: COLORS.SUCCESS },
    { id: 'waisak', month: 5, day: 28, emoji: '🪷', name: 'Hari Raya Waisak 2573 BE', greeting: 'Selamat **Hari Raya Waisak 2573 BE** bagi umat Buddha yang merayakan. *Sabbe Satta Bhavantu Sukhitatta*.', color: COLORS.GOLD },
    { id: 'maulid_nabi', month: 7, day: 23, emoji: '✨', name: 'Maulid Nabi Muhammad SAW 1451 H', greeting: 'Selamat memperingati **Maulid Nabi Muhammad SAW 1451 H** bagi yang merayakan.', color: COLORS.SUCCESS },
    { id: 'isra_mikraj', month: 12, day: 3, emoji: '🌙', name: 'Isra Mikraj Nabi Muhammad SAW 1451 H', greeting: 'Selamat memperingati **Isra Mikraj Nabi Muhammad SAW 1451 H** bagi yang merayakan.', color: COLORS.BRAND },
  ],
};

function getHolidaysForYear(year) {
  const safeYear = Math.floor(Number(year) || 2027);
  const items = [];

  for (const h of FIXED_HOLIDAYS) {
    items.push({
      id: h.id,
      dateKey: formatDateKey(safeYear, h.month, h.day),
      postHourWib: h.postHourWib,
      color: h.color,
      emoji: h.emoji,
      name: h.name(safeYear),
      greeting: h.greeting(safeYear),
    });
  }

  const easter = computeGregorianEaster(safeYear);
  const goodFriday = addDays(safeYear, easter.month, easter.day, -2);
  const ascension = addDays(safeYear, easter.month, easter.day, 39);

  items.push(
    {
      id: 'good_friday',
      dateKey: formatDateKey(goodFriday.year, goodFriday.month, goodFriday.day),
      postHourWib: 7,
      color: COLORS.NEUTRAL,
      emoji: '✝️',
      name: 'Wafat Yesus Kristus (Jumat Agung)',
      greeting: 'Selamat memperingati **Jumat Agung** bagi umat Kristiani yang merayakan. Semoga damai dan keteduhan menyertai kita semua.',
    },
    {
      id: 'easter',
      dateKey: formatDateKey(safeYear, easter.month, easter.day),
      postHourWib: 7,
      color: COLORS.GOLD,
      emoji: '🐣',
      name: 'Hari Raya Paskah (Easter Sunday)',
      greeting: 'Selamat **Hari Raya Paskah** bagi umat Kristiani yang merayakan! Semoga penuh harapan, damai, dan sukacita.\n\n*Happy Easter!*',
    },
    {
      id: 'ascension',
      dateKey: formatDateKey(ascension.year, ascension.month, ascension.day),
      postHourWib: 7,
      color: COLORS.BRAND,
      emoji: '✨',
      name: 'Kenaikan Yesus Kristus',
      greeting: 'Selamat memperingati **Kenaikan Yesus Kristus** bagi umat Kristiani yang merayakan. Semoga damai dan berkah selalu menyertai.',
    }
  );

  for (const h of MOVABLE_HOLIDAYS_BY_YEAR[safeYear] || []) {
    items.push({
      id: h.id,
      dateKey: formatDateKey(safeYear, h.month, h.day),
      postHourWib: 7,
      color: h.color || COLORS.GOLD,
      emoji: h.emoji || '🎉',
      name: h.name,
      greeting: h.greeting,
    });
  }

  return items.sort((a, b) => a.dateKey.localeCompare(b.dateKey) || a.id.localeCompare(b.id));
}

function getHolidaysForDate(dateKey) {
  const year = Number.parseInt(String(dateKey || '').slice(0, 4), 10);
  if (!Number.isFinite(year)) return [];
  return getHolidaysForYear(year).filter((h) => h.dateKey === dateKey);
}

function getUpcomingHolidays(fromDateKey, limit = 8) {
  const startYear = Number.parseInt(String(fromDateKey || '').slice(0, 4), 10) || 2027;
  const combined = [...getHolidaysForYear(startYear), ...getHolidaysForYear(startYear + 1)];
  return combined
    .filter((h) => h.dateKey >= fromDateKey)
    .slice(0, Math.min(20, Math.max(1, limit)));
}

function buildHolidayCard(holiday, guildName = 'Server') {
  const container = buildContainer({
    color: holiday.color || COLORS.GOLD,
    header: `## ${holiday.emoji} ${holiday.name}`,
    sections: [holiday.greeting],
    footer: `${guildName} · ${holiday.dateKey} (WIB)`,
  });
  return {
    ...v2Payload({ container }),
    allowedMentions: { parse: [] },
  };
}

module.exports = {
  FIXED_HOLIDAYS,
  MOVABLE_HOLIDAYS_BY_YEAR,
  computeGregorianEaster,
  getHolidaysForYear,
  getHolidaysForDate,
  getUpcomingHolidays,
  buildHolidayCard,
};
