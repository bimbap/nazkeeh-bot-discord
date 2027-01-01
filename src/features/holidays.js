'use strict';

const { COLORS, buildContainer, textBlock, v2Payload } = require('../ui/v2');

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

function getHolidayUnixTs(holiday) {
  return Math.floor(
    Date.parse(`${holiday.dateKey}T${pad2(holiday.postHourWib)}:00:00+07:00`) / 1000
  );
}

function combineGreeting(greetingId, greetingEn) {
  return [greetingId, greetingEn].filter(Boolean).join('\n\n---\n\n');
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
    reactEmoji: '🎆',
    name: (y) => `Tahun Baru Masehi ${y}`,
    greetingId: (y) =>
      `Selamat Tahun Baru **${y}**!\nTerima kasih sudah melewati tahun sebelumnya bareng di server ini. Semoga di tahun yang baru ini semua diberi kesehatan, rezeki lancar, dan banyak momen seru bareng.\n\nSelamat menikmati awal tahun baru bersama keluarga dan orang terdekat!`,
    greetingEn: (y) =>
      `**Happy New Year ${y}!**\nThank you for spending the past year together in this community. Wishing everyone good health, smooth progress, and plenty of great memories ahead.\n\nHave a wonderful start to ${y}!`,
  },
  {
    id: 'labor_day',
    month: 5,
    day: 1,
    postHourWib: 7,
    color: COLORS.BRAND,
    emoji: '🛠️',
    reactEmoji: '👏',
    name: () => 'Hari Buruh Internasional',
    greetingId: () =>
      'Selamat **Hari Buruh Internasional (May Day)**.\nTerima kasih buat semua yang terus bekerja keras dan berkarya setiap hari. Semoga lelahnya terbayar dengan hasil yang setimpal dan kesejahteraan yang makin baik.\n\nJangan lupa istirahat dan jaga kesehatan hari ini.',
    greetingEn: () =>
      '**Happy International Workers\' Day!**\nThank you to everyone working hard and building every single day. May your efforts always be respected and rewarded.\n\nTake a breather and enjoy your well-deserved rest today.',
  },
  {
    id: 'pancasila',
    month: 6,
    day: 1,
    postHourWib: 7,
    color: COLORS.DANGER,
    emoji: '🇮🇩',
    reactEmoji: '🇮🇩',
    name: () => 'Hari Lahir Pancasila',
    greetingId: () =>
      'Selamat memperingati **Hari Lahir Pancasila**.\nMari terus jaga rasa kebersamaan, saling menghargai perbedaan, dan semangat gotong royong dalam keseharian kita.',
    greetingEn: () =>
      '**Happy Pancasila Day!**\nMay the spirit of unity, mutual respect, and togetherness continue to guide our community every day.',
  },
  {
    id: 'independence',
    month: 8,
    day: 17,
    postHourWib: 7,
    color: COLORS.DANGER,
    emoji: '🇮🇩',
    reactEmoji: '🇮🇩',
    name: (y) => `Hari Kemerdekaan RI (HUT RI ke-${y - 1945})`,
    greetingId: (y) =>
      `Dirgahayu Republik Indonesia ke-**${y - 1945}**! Merdeka!\nSemoga Indonesia terus maju, damai, dan sejahtera, serta generasi mudanya makin kompak membawa energi positif.`,
    greetingEn: (y) =>
      `**Happy ${y - 1945}th Independence Day of Indonesia!**\nWishing our nation lasting peace, progress, and unity for everyone. Merdeka!`,
  },
  {
    id: 'youth_pledge',
    month: 10,
    day: 28,
    postHourWib: 7,
    color: COLORS.BRAND,
    emoji: '🔥',
    reactEmoji: '🔥',
    name: () => 'Hari Sumpah Pemuda',
    greetingId: () =>
      'Selamat **Hari Sumpah Pemuda**.\nSemoga semangat berkarya, saling dukung, dan berani melangkah maju terus hidup di dalam diri kita semua.',
    greetingEn: () =>
      '**Happy Youth Pledge Day!**\nKeep creating, lifting each other up, and bringing positive energy wherever you go.',
  },
  {
    id: 'heroes_day',
    month: 11,
    day: 10,
    postHourWib: 7,
    color: COLORS.DANGER,
    emoji: '🎗️',
    reactEmoji: '🙏',
    name: () => 'Hari Pahlawan',
    greetingId: () =>
      'Selamat memperingati **Hari Pahlawan**.\nTerima kasih atas jasa dan pengorbanan para pahlawan bangsa. Semoga semangat perjuangan mereka terus menginspirasi langkah kita hari ini.',
    greetingEn: () =>
      '**Heroes\' Day Remembrance.**\nHonoring the courage and sacrifice of those who paved the way for our nation. May their spirit continue to inspire us.',
  },
  {
    id: 'mothers_day',
    month: 12,
    day: 22,
    postHourWib: 7,
    color: COLORS.GOLD,
    emoji: '💐',
    reactEmoji: '💐',
    name: () => 'Hari Ibu',
    greetingId: () =>
      'Selamat **Hari Ibu**.\nTerima kasih untuk kasih sayang, kesabaran, dan doa yang tidak pernah putus dari seluruh ibu hebat di luar sana.\n\nSemoga selalu diberi kesehatan dan kebahagiaan.',
    greetingEn: () =>
      '**Happy Mother\'s Day!**\nGrateful for the endless love, patience, and prayers of every wonderful mother out there.\n\nWishing them good health and joy always.',
  },
  {
    id: 'christmas',
    month: 12,
    day: 25,
    postHourWib: 7,
    color: COLORS.SUCCESS,
    emoji: '🎄',
    reactEmoji: '🎄',
    name: () => 'Hari Raya Natal',
    greetingId: () =>
      'Selamat **Hari Raya Natal** bagi teman-teman yang merayakan!\nSemoga damai, sukacita, dan kehangatan Natal selalu menyertai kalian dan keluarga tercinta.\n\nSelamat berkumpul dan menikmati libur akhir tahun!',
    greetingEn: () =>
      '**Merry Christmas!**\nWishing everyone celebrating a peaceful, joyful, and warm Christmas surrounded by loved ones.',
  },
];

// Verified from SKB 3 Menteri (2027) and astronomical Hijri/Lunar estimates (2028-2029).
const MOVABLE_HOLIDAYS_BY_YEAR = {
  2027: [
    {
      id: 'isra_mikraj_1448',
      month: 1,
      day: 5,
      emoji: '🌙',
      reactEmoji: '🙏',
      color: COLORS.BRAND,
      name: 'Isra Mikraj Nabi Muhammad SAW 1448 H',
      greetingId: 'Selamat memperingati **Isra Mikraj Nabi Muhammad SAW 1448 H** bagi yang merayakan.\nSemoga momen ini membawa ketenangan hati, keberkahan, dan semangat untuk terus memperbaiki diri.',
      greetingEn: 'Observing **Isra and Mi\'raj 1448 H**.\nMay this meaningful occasion bring peace, blessings, and renewed sincerity to everyone celebrating.',
    },
    {
      id: 'imlek',
      month: 2,
      day: 6,
      emoji: '🧧',
      reactEmoji: '🧧',
      color: COLORS.DANGER,
      name: 'Tahun Baru Imlek 2578 Kongzili',
      greetingId: 'Selamat **Tahun Baru Imlek 2578 Kongzili**! *Gong Xi Fa Cai.*\nSemoga tahun yang baru ini dipenuhi kesehatan, kelancaran rezeki, dan kebersamaan yang hangat bareng keluarga.',
      greetingEn: '**Happy Lunar New Year 2578!** *Gong Xi Fa Cai.*\nWishing you good health, prosperity, and joyful moments with family throughout the new year.',
    },
    {
      id: 'nyepi',
      month: 3,
      day: 8,
      emoji: '🕯️',
      reactEmoji: '🙏',
      color: COLORS.GOLD,
      name: 'Hari Suci Nyepi (Tahun Baru Saka 1949)',
      greetingId: 'Selamat **Hari Suci Nyepi, Tahun Baru Saka 1949** bagi umat Hindu yang merayakan.\nSemoga damai dan keheningan *Catur Brata Penyepian* membawa keseimbangan serta kejernihan hati.',
      greetingEn: '**Happy Nyepi Day (Saka New Year 1949).**\nWishing peace, stillness, and reflection to everyone observing the Day of Silence.',
    },
    {
      id: 'idul_fitri',
      month: 3,
      day: 10,
      emoji: '🌙',
      reactEmoji: '🙏',
      color: COLORS.SUCCESS,
      name: 'Hari Raya Idul Fitri 1448 H',
      greetingId: 'Hari kemenangan telah tiba. Setelah sebulan penuh menjalankan ibadah, mari kita rayakan dengan hati yang bersih, penuh syukur, dan saling memaafkan.\n\n*Taqabbalallahu minna wa minkum*, mohon maaf lahir dan batin. Selamat berkumpul bersama keluarga tercinta!',
      greetingEn: '**Eid al-Fitr Mubarak!**\nAfter a month of devotion, may we celebrate with a clean heart full of gratitude and forgiveness. Wishing you and your loved ones peace, warmth, and lasting togetherness.',
    },
    {
      id: 'idul_adha',
      month: 5,
      day: 17,
      emoji: '🕌',
      reactEmoji: '🙏',
      color: COLORS.SUCCESS,
      name: 'Hari Raya Idul Adha 1448 H',
      greetingId: 'Selamat **Hari Raya Idul Adha 1448 H** bagi umat Muslim yang merayakan.\nSemoga momen penuh keikhlasan ini membawa keberkahan, ketulusan, dan semangat berbagi untuk sesama.\n\n*Taqabbalallahu minna wa minkum.*',
      greetingEn: '**Eid al-Adha Mubarak!**\nMay this sacred celebration remind us of sincerity, sacrifice, and compassion toward others. Wishing you and your loved ones peace and countless blessings.',
    },
    {
      id: 'waisak',
      month: 5,
      day: 20,
      emoji: '🪷',
      reactEmoji: '🪷',
      color: COLORS.GOLD,
      name: 'Hari Raya Waisak 2571 BE',
      greetingId: 'Selamat **Hari Raya Waisak 2571 BE** bagi umat Buddha yang merayakan.\n*Sabbe Satta Bhavantu Sukhitatta* — semoga semua makhluk hidup berbahagia dan damai.',
      greetingEn: '**Happy Vesak Day 2571 BE.**\nMay peace, wisdom, and compassion fill every heart. Wishing happiness to all living beings.',
    },
    {
      id: 'tahun_baru_islam',
      month: 6,
      day: 6,
      emoji: '🌙',
      reactEmoji: '🙏',
      color: COLORS.SUCCESS,
      name: 'Tahun Baru Islam 1449 H (1 Muharam)',
      greetingId: 'Selamat **Tahun Baru Islam 1449 H (1 Muharam)**.\nSemoga menjadi awal langkah yang lebih baik, penuh berkah, dan dimudahkan dalam setiap urusan.',
      greetingEn: '**Happy Islamic New Year 1449 H.**\nWishing everyone a blessed new chapter filled with kindness, clarity, and steady growth.',
    },
    {
      id: 'maulid_nabi',
      month: 8,
      day: 15,
      emoji: '✨',
      reactEmoji: '🙏',
      color: COLORS.SUCCESS,
      name: 'Maulid Nabi Muhammad SAW 1449 H',
      greetingId: 'Selamat memperingati **Maulid Nabi Muhammad SAW 1449 H** bagi yang merayakan.\nSemoga damai, kebaikan, dan keteladanan selalu hadir dalam keseharian kita.',
      greetingEn: 'Observing **Mawlid al-Nabi 1449 H**.\nMay this day bring peace, compassion, and blessings to everyone celebrating.',
    },
    {
      id: 'isra_mikraj_1449',
      month: 12,
      day: 26,
      emoji: '🌙',
      reactEmoji: '🙏',
      color: COLORS.BRAND,
      name: 'Isra Mikraj Nabi Muhammad SAW 1449 H',
      greetingId: 'Selamat memperingati **Isra Mikraj Nabi Muhammad SAW 1449 H** bagi yang merayakan.\nSemoga membawa keberkahan, ketenangan hati, dan kemudahan langkah ke depan.',
      greetingEn: 'Observing **Isra and Mi\'raj 1449 H**.\nMay this meaningful occasion bring peace, blessings, and renewed sincerity to everyone celebrating.',
    },
  ],
  2028: [
    {
      id: 'imlek',
      month: 1,
      day: 26,
      emoji: '🧧',
      reactEmoji: '🧧',
      color: COLORS.DANGER,
      name: 'Tahun Baru Imlek 2579 Kongzili',
      greetingId: 'Selamat **Tahun Baru Imlek 2579 Kongzili**! *Gong Xi Fa Cai.*\nSemoga sehat, sukses, dan penuh keberuntungan sepanjang tahun bersama keluarga.',
      greetingEn: '**Happy Lunar New Year 2579!** *Gong Xi Fa Cai.*\nWishing you good health, prosperity, and warmth throughout the year.',
    },
    {
      id: 'idul_fitri',
      month: 2,
      day: 27,
      emoji: '🌙',
      reactEmoji: '🙏',
      color: COLORS.SUCCESS,
      name: 'Hari Raya Idul Fitri 1449 H',
      greetingId: 'Selamat **Hari Raya Idul Fitri 1449 H**!\n*Taqabbalallahu minna wa minkum*, mohon maaf lahir dan batin. Semoga hari kemenangan membawa kedamaian dan kebersamaan.',
      greetingEn: '**Eid al-Fitr Mubarak!**\nWishing you and your family peace, forgiveness, and lasting joy on this blessed Eid.',
    },
    {
      id: 'nyepi',
      month: 3,
      day: 26,
      emoji: '🕯️',
      reactEmoji: '🙏',
      color: COLORS.GOLD,
      name: 'Hari Suci Nyepi (Tahun Baru Saka 1950)',
      greetingId: 'Selamat **Hari Suci Nyepi, Tahun Baru Saka 1950** bagi umat Hindu yang merayakan.\nSemoga damai dan hening menyertai *Catur Brata Penyepian*.',
      greetingEn: '**Happy Nyepi Day (Saka New Year 1950).**\nWishing peace and quiet reflection to everyone observing the Day of Silence.',
    },
    {
      id: 'idul_adha',
      month: 5,
      day: 5,
      emoji: '🕌',
      reactEmoji: '🙏',
      color: COLORS.SUCCESS,
      name: 'Hari Raya Idul Adha 1449 H',
      greetingId: 'Selamat **Hari Raya Idul Adha 1449 H** bagi umat Muslim yang merayakan.\nSemoga keberkahan, keikhlasan, dan semangat berbagi selalu terjaga.',
      greetingEn: '**Eid al-Adha Mubarak!**\nMay this sacred celebration bring peace, sincerity, and countless blessings to you and your loved ones.',
    },
    {
      id: 'waisak',
      month: 5,
      day: 9,
      emoji: '🪷',
      reactEmoji: '🪷',
      color: COLORS.GOLD,
      name: 'Hari Raya Waisak 2572 BE',
      greetingId: 'Selamat **Hari Raya Waisak 2572 BE** bagi umat Buddha yang merayakan.\n*Sabbe Satta Bhavantu Sukhitatta* — semoga semua makhluk berbahagia.',
      greetingEn: '**Happy Vesak Day 2572 BE.**\nWishing peace, wisdom, and happiness to all living beings.',
    },
    {
      id: 'tahun_baru_islam',
      month: 5,
      day: 25,
      emoji: '🌙',
      reactEmoji: '🙏',
      color: COLORS.SUCCESS,
      name: 'Tahun Baru Islam 1450 H (1 Muharam)',
      greetingId: 'Selamat **Tahun Baru Islam 1450 H**.\nSemoga menjadi awal tahun yang penuh berkah, kebaikan, dan langkah baru yang mantap.',
      greetingEn: '**Happy Islamic New Year 1450 H.**\nWishing everyone a blessed and meaningful year ahead.',
    },
    {
      id: 'maulid_nabi',
      month: 8,
      day: 3,
      emoji: '✨',
      reactEmoji: '🙏',
      color: COLORS.SUCCESS,
      name: 'Maulid Nabi Muhammad SAW 1450 H',
      greetingId: 'Selamat memperingati **Maulid Nabi Muhammad SAW 1450 H** bagi yang merayakan.\nSemoga damai dan kebaikan selalu menyertai keseharian kita.',
      greetingEn: 'Observing **Mawlid al-Nabi 1450 H**.\nWishing peace and blessings to everyone celebrating.',
    },
    {
      id: 'isra_mikraj',
      month: 12,
      day: 14,
      emoji: '🌙',
      reactEmoji: '🙏',
      color: COLORS.BRAND,
      name: 'Isra Mikraj Nabi Muhammad SAW 1450 H',
      greetingId: 'Selamat memperingati **Isra Mikraj Nabi Muhammad SAW 1450 H** bagi yang merayakan.\nSemoga membawa keberkahan dan ketenangan hati.',
      greetingEn: 'Observing **Isra and Mi\'raj 1450 H**.\nWishing peace and blessings to everyone celebrating.',
    },
  ],
  2029: [
    {
      id: 'imlek',
      month: 2,
      day: 13,
      emoji: '🧧',
      reactEmoji: '🧧',
      color: COLORS.DANGER,
      name: 'Tahun Baru Imlek 2580 Kongzili',
      greetingId: 'Selamat **Tahun Baru Imlek 2580 Kongzili**! *Gong Xi Fa Cai.*\nSemoga sehat, sukses, dan penuh keberuntungan sepanjang tahun.',
      greetingEn: '**Happy Lunar New Year 2580!** *Gong Xi Fa Cai.*\nWishing you good health, prosperity, and joy throughout the year.',
    },
    {
      id: 'idul_fitri',
      month: 2,
      day: 14,
      emoji: '🌙',
      reactEmoji: '🙏',
      color: COLORS.SUCCESS,
      name: 'Hari Raya Idul Fitri 1450 H',
      greetingId: 'Selamat **Hari Raya Idul Fitri 1450 H**!\n*Taqabbalallahu minna wa minkum*, mohon maaf lahir dan batin. Selamat berkumpul bersama keluarga tercinta.',
      greetingEn: '**Eid al-Fitr Mubarak!**\nWishing you and your family peace, forgiveness, and lasting joy.',
    },
    {
      id: 'nyepi',
      month: 3,
      day: 15,
      emoji: '🕯️',
      reactEmoji: '🙏',
      color: COLORS.GOLD,
      name: 'Hari Suci Nyepi (Tahun Baru Saka 1951)',
      greetingId: 'Selamat **Hari Suci Nyepi, Tahun Baru Saka 1951** bagi umat Hindu yang merayakan.\nSemoga damai dan hening menyertai *Catur Brata Penyepian*.',
      greetingEn: '**Happy Nyepi Day (Saka New Year 1951).**\nWishing peace and quiet reflection to everyone observing.',
    },
    {
      id: 'idul_adha',
      month: 4,
      day: 24,
      emoji: '🕌',
      reactEmoji: '🙏',
      color: COLORS.SUCCESS,
      name: 'Hari Raya Idul Adha 1450 H',
      greetingId: 'Selamat **Hari Raya Idul Adha 1450 H** bagi umat Muslim yang merayakan.\nSemoga keberkahan dan semangat berbagi selalu terjaga.',
      greetingEn: '**Eid al-Adha Mubarak!**\nWishing peace, sincerity, and countless blessings to everyone celebrating.',
    },
    {
      id: 'tahun_baru_islam',
      month: 5,
      day: 14,
      emoji: '🌙',
      reactEmoji: '🙏',
      color: COLORS.SUCCESS,
      name: 'Tahun Baru Islam 1451 H (1 Muharam)',
      greetingId: 'Selamat **Tahun Baru Islam 1451 H**.\nSemoga penuh berkah, kebaikan, dan langkah baru yang lebih baik.',
      greetingEn: '**Happy Islamic New Year 1451 H.**\nWishing everyone a blessed new year ahead.',
    },
    {
      id: 'waisak',
      month: 5,
      day: 28,
      emoji: '🪷',
      reactEmoji: '🪷',
      color: COLORS.GOLD,
      name: 'Hari Raya Waisak 2573 BE',
      greetingId: 'Selamat **Hari Raya Waisak 2573 BE** bagi umat Buddha yang merayakan.\n*Sabbe Satta Bhavantu Sukhitatta* — semoga semua makhluk berbahagia.',
      greetingEn: '**Happy Vesak Day 2573 BE.**\nWishing peace and happiness to all living beings.',
    },
    {
      id: 'maulid_nabi',
      month: 7,
      day: 23,
      emoji: '✨',
      reactEmoji: '🙏',
      color: COLORS.SUCCESS,
      name: 'Maulid Nabi Muhammad SAW 1451 H',
      greetingId: 'Selamat memperingati **Maulid Nabi Muhammad SAW 1451 H** bagi yang merayakan.\nSemoga damai dan kebaikan selalu hadir.',
      greetingEn: 'Observing **Mawlid al-Nabi 1451 H**.\nWishing peace and blessings to everyone celebrating.',
    },
    {
      id: 'isra_mikraj',
      month: 12,
      day: 3,
      emoji: '🌙',
      reactEmoji: '🙏',
      color: COLORS.BRAND,
      name: 'Isra Mikraj Nabi Muhammad SAW 1451 H',
      greetingId: 'Selamat memperingati **Isra Mikraj Nabi Muhammad SAW 1451 H** bagi yang merayakan.\nSemoga membawa keberkahan dan ketenangan hati.',
      greetingEn: 'Observing **Isra and Mi\'raj 1451 H**.\nWishing peace and blessings to everyone celebrating.',
    },
  ],
};

function getHolidaysForYear(year) {
  const safeYear = Math.floor(Number(year) || 2027);
  const items = [];

  for (const h of FIXED_HOLIDAYS) {
    const greetingId = h.greetingId(safeYear);
    const greetingEn = h.greetingEn(safeYear);
    items.push({
      id: h.id,
      dateKey: formatDateKey(safeYear, h.month, h.day),
      postHourWib: h.postHourWib,
      color: h.color,
      emoji: h.emoji,
      reactEmoji: h.reactEmoji || h.emoji,
      name: h.name(safeYear),
      greetingId,
      greetingEn,
      greeting: combineGreeting(greetingId, greetingEn),
    });
  }

  const easter = computeGregorianEaster(safeYear);
  const goodFriday = addDays(safeYear, easter.month, easter.day, -2);
  const ascension = addDays(safeYear, easter.month, easter.day, 39);

  const christianMovable = [
    {
      id: 'good_friday',
      dateKey: formatDateKey(goodFriday.year, goodFriday.month, goodFriday.day),
      postHourWib: 7,
      color: COLORS.NEUTRAL,
      emoji: '✝️',
      reactEmoji: '🙏',
      name: 'Wafat Yesus Kristus (Jumat Agung)',
      greetingId: 'Selamat memperingati **Jumat Agung** bagi umat Kristiani yang merayakan.\nSemoga damai, keteduhan, dan pengharapan selalu menyertai kita semua.',
      greetingEn: 'Observing **Good Friday**.\nWishing peace, stillness, and strength to everyone commemorating this day.',
    },
    {
      id: 'easter',
      dateKey: formatDateKey(safeYear, easter.month, easter.day),
      postHourWib: 7,
      color: COLORS.GOLD,
      emoji: '🐣',
      reactEmoji: '🐣',
      name: 'Hari Raya Paskah (Easter Sunday)',
      greetingId: 'Selamat **Hari Raya Paskah** bagi umat Kristiani yang merayakan!\nSemoga penuh harapan baru, damai, dan sukacita bersama keluarga.',
      greetingEn: '**Happy Easter!**\nWishing everyone celebrating renewed hope, peace, and joyful moments with loved ones.',
    },
    {
      id: 'ascension',
      dateKey: formatDateKey(ascension.year, ascension.month, ascension.day),
      postHourWib: 7,
      color: COLORS.BRAND,
      emoji: '✨',
      reactEmoji: '🙏',
      name: 'Kenaikan Yesus Kristus',
      greetingId: 'Selamat memperingati **Kenaikan Yesus Kristus** bagi umat Kristiani yang merayakan.\nSemoga damai dan berkah selalu menyertai langkah kalian.',
      greetingEn: 'Observing **Ascension Day**.\nWishing peace and blessings to everyone celebrating.',
    },
  ];

  for (const h of christianMovable) {
    items.push({ ...h, greeting: combineGreeting(h.greetingId, h.greetingEn) });
  }

  for (const h of MOVABLE_HOLIDAYS_BY_YEAR[safeYear] || []) {
    items.push({
      id: h.id,
      dateKey: formatDateKey(safeYear, h.month, h.day),
      postHourWib: 7,
      color: h.color || COLORS.GOLD,
      emoji: h.emoji || '🎉',
      reactEmoji: h.reactEmoji || h.emoji || '🎉',
      name: h.name,
      greetingId: h.greetingId,
      greetingEn: h.greetingEn,
      greeting: combineGreeting(h.greetingId, h.greetingEn),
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

function buildHolidayCard(holiday, guildName = 'Server', { pingEveryone = false } = {}) {
  const sections = [holiday.greetingId || holiday.greeting, holiday.greetingEn].filter(Boolean);
  const container = buildContainer({
    color: holiday.color || COLORS.GOLD,
    header: `## ${holiday.emoji} ${holiday.name}`,
    sections,
    footer: `${guildName} · ${holiday.dateKey} (WIB)`,
  });
  const payload = v2Payload({ container });
  if (pingEveryone) {
    payload.components = [textBlock('@everyone'), ...payload.components];
  }
  return {
    ...payload,
    allowedMentions: { parse: pingEveryone ? ['everyone'] : [] },
  };
}

const HOLIDAY_KEYWORD_RULES = [
  { id: 'tahun_baru_islam', re: /\b(?:tahun\s+baru\s+islam(?:nya)?|1\s+muhar+am|muhar+am(?:nya)?)\b/i },
  { id: 'imlek', re: /\b(?:imlek(?:nya)?|cny|chinese\s+new\s+year|lunar\s+new\s+year|gong\s+xi)\b/i },
  { id: 'new_year', re: /\b(?:tahun\s+baru(?:nya)?|new\s+year(?:s)?|hny)\b/i },
  { id: 'nyepi', re: /\bnyepi(?:nya)?\b/i },
  { id: 'idul_fitri', re: /\b(?:idul\s+fitri(?:nya)?|lebaran(?:nya)?|eid\s+al[\s-]*fitr|eid\s+mubarak|minal\s+aidin)\b/i },
  { id: 'idul_adha', re: /\b(?:idul\s+adha(?:nya)?|lebaran\s+haji|qurban(?:nya)?|kurban(?:nya)?|eid\s+al[\s-]*adha)\b/i },
  { id: 'waisak', re: /\b(?:waisak(?:nya)?|vesak)\b/i },
  { id: 'good_friday', re: /\b(?:jumat\s+agung(?:nya)?|good\s+friday)\b/i },
  { id: 'easter', re: /\b(?:paskah(?:nya)?|easter)\b/i },
  { id: 'ascension', re: /\b(?:kenaikan\s+yesus|ascension)\b/i },
  { id: 'christmas', re: /\b(?:natal(?:nya)?|christmas|xmas)\b/i },
  { id: 'independence', re: /\b(?:17\s*agustus(?:an)?|kemerdekaan(?:nya)?|hut\s+ri|dirgahayu)\b/i },
  { id: 'pancasila', re: /\bpancasila\b/i },
  { id: 'youth_pledge', re: /\bsumpah\s+pemuda\b/i },
  { id: 'heroes_day', re: /\bhari\s+pahlawan\b/i },
  { id: 'mothers_day', re: /\bhari\s+ibu\b/i },
  { id: 'labor_day', re: /\b(?:hari\s+buruh|may\s+day)\b/i },
  { id: 'maulid_nabi', re: /\b(?:maulid(?:nya)?|mawlid)\b/i },
  { id: 'isra_mikraj', re: /\b(?:isra\s+mi['’]?raj(?:nya)?|isra\s+mikraj(?:nya)?)\b/i },
];

function findHolidayMatchById(targetId, fromDateKey, { allowRecentDays = 0 } = {}) {
  const startYear = Number.parseInt(String(fromDateKey || '').slice(0, 4), 10) || 2027;
  const combined = allowRecentDays > 0
    ? [...getHolidaysForYear(startYear - 1), ...getHolidaysForYear(startYear), ...getHolidaysForYear(startYear + 1)]
    : [...getHolidaysForYear(startYear), ...getHolidaysForYear(startYear + 1)];
  const matchesId = (h) => h.id === targetId || (targetId === 'isra_mikraj' && h.id.startsWith('isra_mikraj'));
  if (allowRecentDays > 0) {
    const fromMs = Date.parse(`${fromDateKey}T00:00:00+07:00`);
    const recentMatch = combined.find((h) => {
      if (!matchesId(h)) return false;
      const diffDays = Math.round((Date.parse(`${h.dateKey}T00:00:00+07:00`) - fromMs) / 86_400_000);
      return diffDays >= -allowRecentDays && diffDays <= 0;
    });
    if (recentMatch) return recentMatch;
  }
  return (
    combined.find((h) => matchesId(h) && h.dateKey >= fromDateKey) ||
    combined.find((h) => matchesId(h)) ||
    null
  );
}

/**
 * Local zero-API-cost holiday Q&A, celebration banter, and live Discord countdown.
 * Returns { reply, exactCountdown, holiday } or null.
 */
function resolveHolidayChat(rawText, { mode = 'tongkrongan', nowMs = Date.now() } = {}) {
  const clean = String(rawText || '').replace(/<@!?\d+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return null;

  const wibNow = new Date(nowMs + 7 * 3600_000);
  const todayKey = wibNow.toISOString().slice(0, 10);

  const isCountdownQuery = /\b(?:kapan|berapa\s+(?:hari|jam)\s+lagi|tanggal\s+berapa|when\s+is|countdown)\b/i.test(clean);
  const isGenericUpcoming = /\b(?:hari\s+besar|libur)\s+(?:berikutnya|selanjutnya|terdekat)\b/i.test(clean)
    || /\b(?:upcoming|next)\s+holiday\b/i.test(clean);
  const isCelebrateQuery = /\b(?:ngerayain|rayain|merayakan|celebrate|celebrating)\b/i.test(clean);
  const isGreeting = /\b(?:selamat|met|happy|merry|gong\s+xi|minal\s+aidin|eid\s+mubarak|dirgahayu|hny)\b/i.test(clean);

  let matchedId = null;
  for (const rule of HOLIDAY_KEYWORD_RULES) {
    if (rule.re.test(clean)) {
      matchedId = rule.id;
      break;
    }
  }

  if (!matchedId && !isGenericUpcoming) return null;
  if (!isCountdownQuery && !isGenericUpcoming && !isCelebrateQuery && !isGreeting) return null;

  const holiday = isGenericUpcoming && !matchedId
    ? getUpcomingHolidays(todayKey, 1)[0]
    : findHolidayMatchById(matchedId, todayKey, {
      allowRecentDays: isGreeting && !isCountdownQuery ? 2 : 0,
    });
  if (!holiday) return null;

  const unixTs = getHolidayUnixTs(holiday);
  const diffDays = Math.round(
    (Date.parse(`${holiday.dateKey}T00:00:00+07:00`) - Date.parse(`${todayKey}T00:00:00+07:00`)) / 86_400_000
  );
  const isToday = diffDays === 0;
  const isSoon = diffDays > 0 && diffDays <= 7;
  const isRecent = diffDays < 0 && diffDays >= -2;
  const casual = mode !== 'santai';

  if (isCountdownQuery || isGenericUpcoming) {
    const reply = isToday
      ? `${holiday.emoji} **${holiday.name}** itu hari ini lah! (${holiday.dateKey})`
      : `${holiday.emoji} **${holiday.name}** jatuh di **\`${holiday.dateKey}\`** (<t:${unixTs}:R>).`;
    return { reply, exactCountdown: true, holiday };
  }

  if (isCelebrateQuery) {
    if (isToday) {
      return {
        reply: `${holiday.emoji} Aku kan bot, ngerayainnya ya standby ngejagain server ini sambil ucapin **${holiday.name}** buat warga.`,
        exactCountdown: false,
        holiday,
      };
    }
    const lead = casual
      ? 'Gua mah bot, paling ngerayainnya sambil standby di server aja.'
      : 'Aku kan bot, jadi ngerayainnya sambil nemenin warga di server.';
    return {
      reply: `${holiday.emoji} ${lead} **${holiday.name}** tinggal <t:${unixTs}:R> (\`${holiday.dateKey}\`).`,
      exactCountdown: false,
      holiday,
    };
  }

  if (isGreeting) {
    if (isSoon) {
      const tease = casual ? 'Wkwk belum ganti tanggal bro,' : 'Masih sebentar lagi nih,';
      return {
        reply: `${holiday.emoji} ${tease} **${holiday.name}** masih <t:${unixTs}:R> (\`${holiday.dateKey}\`). Tapi duluan ya, selamat menyambut!`,
        exactCountdown: false,
        holiday,
      };
    }
    if (isToday || isRecent) {
      return {
        reply: `${holiday.emoji} Selamat **${holiday.name}** juga! Semoga sehat, lancar, dan seru terus hari ini.`,
        exactCountdown: false,
        holiday,
      };
    }
    return {
      reply: `${holiday.emoji} Makasih ucapannya! **${holiday.name}** berikutnya jatuh di **\`${holiday.dateKey}\`** (<t:${unixTs}:R>).`,
      exactCountdown: false,
      holiday,
    };
  }

  return null;
}

function getHolidayChatReply(rawText, options = {}) {
  return resolveHolidayChat(rawText, options)?.reply || null;
}

module.exports = {
  FIXED_HOLIDAYS,
  MOVABLE_HOLIDAYS_BY_YEAR,
  computeGregorianEaster,
  getHolidaysForYear,
  getHolidaysForDate,
  getUpcomingHolidays,
  buildHolidayCard,
  resolveHolidayChat,
  getHolidayChatReply,
};
