'use strict';

const RECENT_HISTORY_LIMIT = 6;
const channelHistory = new Map();

const EN_HINTS = new Set([
  'hello', 'hey', 'hi', 'gm', 'gn', 'good', 'morning', 'night', 'evening', 'afternoon',
  'how', 'are', 'you', 'what', 'who', 'why', 'when', 'where', 'can', 'could', 'should',
  'would', 'please', 'thanks', 'thank', 'thx', 'sorry', 'stupid', 'dumb', 'trash',
  'shut', 'up', 'useless', 'mid', 'boring', 'bored', 'tired', 'sleep', 'sleepy', 'hungry',
  'food', 'coffee', 'eat', 'homework', 'thesis', 'exam', 'study', 'assignment', 'deadline',
  'game', 'play', 'music', 'song', 'help', 'bot', 'bro', 'dude', 'lol', 'lmao', 'fr',
  'actually', 'really', 'maybe', 'love', 'goat', 'best', 'nice', 'cool', 'sad', 'stressed',
  'wyd', 'hru', 'or', 'your', 'me', 'my', 'im', 'is', 'am', 'do', 'dont', 'not',
]);

const ID_HINTS = new Set([
  'halo', 'hallo', 'hai', 'pagi', 'siang', 'sore', 'malam', 'woi', 'oy', 'bang', 'bro',
  'apa', 'siapa', 'kenapa', 'kapan', 'dimana', 'gimana', 'bisa', 'ga', 'gak', 'nggak',
  'engga', 'kaga', 'dong', 'sih', 'nih', 'deh', 'ya', 'yah', 'yuk', 'gas', 'kuy',
  'makasih', 'makasi', 'celek', 'jelek', 'apasi', 'berisik', 'bacot', 'diem', 'bungkam',
  'gebukin', 'bego', 'bodoh', 'tolol', 'goblok', 'cupu', 'ampas', 'skripsi', 'uas', 'uts',
  'metopen', 'tugas', 'dosen', 'magang', 'revisi', 'kuliah', 'emoh', 'mabar', 'turu',
  'ngantuk', 'tidur', 'begadang', 'laper', 'lapar', 'makan', 'kopi', 'ngopi', 'mie',
  'indomie', 'gabut', 'bosen', 'bosan', 'capek', 'cape', 'lelah', 'sedih', 'galau',
  'muak', 'stres', 'ngakak', 'wkwk', 'njir', 'anjir', 'gilak', 'bjir', 'cok', 'jancok',
  'lu', 'elu', 'gw', 'gue', 'aku', 'kamu', 'dia', 'atau', 'ato', 'mending', 'menurutmu',
  'apakah', 'sayang', 'keren', 'mantap', 'cakep', 'ganteng', 'lagu', 'musik', 'bantu',
  'tolong', 'sehat', 'kabar', 'ngapain', 'lagi',
]);

const INTENTS = [
  {
    id: 'islamic_greeting',
    phrases: ['assalamualaikum', 'assalamu alaikum', 'asalamualaikum', 'samlekum', 'aslm'],
    strong: ['salam'],
    weak: [],
    replies: {
      id: [
        'Waalaikumsalam warahmatullahi wabarakatuh! Gimana kabarnya hari ini? ✨',
        'Waalaikumsalam! Sehat terus ya, ada cerita apa nih? 😊',
        'Waalaikumsalam bosku, semoga harinya lancar jaya!',
      ],
      en: [
        'Waalaikumsalam! Hope your day is going great ✨',
        'Waalaikumsalam! Wishing you peace and good vibes today 😊',
      ],
    },
  },
  {
    id: 'roast_banter',
    phrases: [
      'apa sih', 'apasi lu', 'shut up', 'good for nothing', 'diam lu', 'diem lu',
      'jangan berisik', 'gak guna', 'ga guna', 'bot ampas', 'bot jelek',
    ],
    strong: [
      'celek', 'jelek', 'apasi', 'berisik', 'bacot', 'diem', 'bungkam', 'gebukin',
      'bego', 'bodoh', 'tolol', 'goblok', 'cupu', 'ampas', 'cringe', 'noob',
      'stupid', 'dumb', 'trash', 'useless', 'annoying', 'ugly', 'mid', 'ratio',
    ],
    weak: ['salah', 'parah', 'nyebelin', 'nyeselin'],
    replies: {
      id: [
        'Ehh santai dong, sensitif amat lagi belum ngopi ya? ☕😏',
        'Woi dibilang celek, ngaca dulu sebelum ngetik 😭',
        'Apasi apasi, aku tuh lagi kerja rodi 24 jam di server ini loh! 😤',
        'Duh kalau aku berisik, nanti server ini sepi kayak hati yang nungguin chat balasan 💀',
        'Jangan digebukin dong, aku cuma bot tak berdosa yang nyari makan dari listrik 🥲',
        'Galak banget hari ini, abis kena revisi atau kalah ranked nih? 👀',
        'Berani-beraninya ngatain aku, mau aku muter lagu galau 3 jam nonstop? 🎧',
      ],
      en: [
        'Easy there! Did someone skip their morning coffee? ☕😏',
        'Bold words from someone beefing with a 24/7 Discord bot 💀',
        'Hey I work hard around here! Show some respect or I am playing sad songs all night 😤',
        'Sounds like a skill issue tbh 👀',
        'Bro woke up and chose violence against a harmless bot 😭',
      ],
    },
  },
  {
    id: 'kuliah_tugas',
    phrases: ['kerja kelompok', 'revisi dosen', 'besok skripsi', 'besok magang', 'ngerjain metopen', 'tugas kuliah'],
    strong: [
      'skripsi', 'uas', 'uts', 'metopen', 'tugas', 'dosen', 'magang', 'revisi',
      'kuliah', 'deadline', 'praktikum', 'makalah', 'jurnal', 'proposal', 'emoh',
      'thesis', 'exam', 'homework', 'assignment', 'study', 'studying', 'lecture', 'professor',
    ],
    weak: ['nilai', 'kampus', 'kelas', 'ujian', 'bab', 'sempro', 'sidang'],
    replies: {
      id: [
        'Jujur aku bukan joki tugas, tapi kalau butuh ditemenin ngerjain sambil nyetel musik `/music play` gas banget 🎧',
        'Metopen/skripsi tuh memang musuh abadi mahasiswa, cicil 1 paragraf dulu biar nggak meledak pas H-1 💀',
        'Semangat UAS/skripsinya! Jangan cuma bilang "emoh", nanti dosennya ikut sedih 😭',
        'Besok magang/sidang? Minimal tidur cukup 6 jam lah, jangan begadang modal kopi saset doang ☕',
        'Revisi boleh datang silih berganti, yang penting mental tetap baja bosku! 🔥',
        'Daripada stres mikirin deadline, tarik napas dulu 5 menit terus hajar dikit-dikit 💪',
      ],
      en: [
        'I cannot write your thesis for you, but I can drop a focus playlist with `/music play` 🎧',
        'Deadlines are temporary, surviving the semester is legendary. Knock out one small section first! 💪',
        'Grab water, close the 15 random browser tabs, and cook that assignment 🔥',
        'Academic comeback starts right after you stop scrolling Discord 👀',
      ],
    },
  },
  {
    id: 'gaming_mabar',
    phrases: ['main bareng', 'kalah terus', 'lose streak', 'win streak', 'push rank', 'launch pad'],
    strong: [
      'mabar', 'dc', 'lag', 'valorant', 'valo', 'hsr', 'starrail', 'minecraft',
      'roblox', 'cdid', 'apex', 'hok', 'gacha', 'kalah', 'menang', 'rank',
      'carry', 'nobar', 'game', 'gaming', 'pity', 'pull', 'genshin', 'ranked',
    ],
    weak: ['main', 'tim', 'party', 'vc', 'room', 'server', 'update', 'bug', 'patch'],
    replies: {
      id: [
        'Gas mabar! Jangan lupa masuk VC dulu, aku siap nemenin pakai `/music play` biar aim makin gacor 🎯',
        'Lose streak? Salahin server, salahin lag, pokoknya jangan salahin diri sendiri dulu 😌',
        'Semoga gacha berikutnya nggak ampas dan dapet early pity! ✨',
        'Hati-hati kalau DC terus, nanti malah rebahan bukan push rank 💀',
        'Nongkrong di Room VC dulu lah, siapa tahu ada yang mau nge-carry nih 🔥',
      ],
      en: [
        'Queue up! Jump in VC and fire `/music play` for that +10% aim buff 🎯',
        'Blame the lag, blame the patch, never blame your own aim 😌',
        'Wishing you early pity and zero disconnects tonight ✨',
        'Time to lock in — stop throwing the elo 💀',
      ],
    },
  },
  {
    id: 'sleep_night',
    phrases: ['good night', 'selamat tidur', 'mau tidur', 'belum tidur', 'tidak bisa tidur'],
    strong: ['ngantuk', 'tidur', 'turu', 'begadang', 'insomnia', 'sleep', 'sleepy', 'gn', 'nap', 'bedtime'],
    weak: ['rebahan', 'lelah', 'malam', 'subuh'],
    replies: {
      id: [
        'Udah ngantuk tuh tanda dari semesta buat turu bosku, jangan scroll terus 😴',
        'Gass tidur! Besok bangun seger biar nggak kayak zombie pas aktivitas 💤',
        'Begadang terus nih? Awas mata panda permanen, istirahat dulu yaa 🌙',
        'Turu dulu lah, server tetap aku jagain 24 jam kok ✨',
      ],
      en: [
        'Go get some real sleep! The server will still be here tomorrow 🌙',
        'Close Discord and hit the pillow, future you will thank you 😴',
        'Good night! Do not let the 3 AM rabbit hole win tonight 💤',
      ],
    },
  },
  {
    id: 'food_coffee',
    phrases: ['mau makan', 'belum makan', 'pengen kopi', 'pengen makan', 'minum air'],
    strong: ['laper', 'lapar', 'makan', 'kopi', 'ngopi', 'mie', 'indomie', 'nasgor', 'hungry', 'coffee', 'eat', 'food', 'snack', 'tea'],
    weak: ['haus', 'minum', 'teh', 'jajan', 'air'],
    replies: {
      id: [
        'Makan dulu sana! Otak nggak bisa mikir jernih kalau perut konser keroncongan 🍜',
        'Indomie rebus pake telor setengah mateng? Fix nggak ada obat sih 😋',
        'Ngopi boleh, tapi jangan lupa selingi air putih biar ginjal nggak demo 💧☕',
        'Ayo pesen makan sekarang daripada nanti cuma ngelamun di depan layar!',
      ],
      en: [
        'Go eat something real! Your brain runs better on actual fuel 🍜',
        'Coffee is great, just remember to drink water too 💧☕',
        'Grab a snack right now before you turn hangry 😋',
      ],
    },
  },
  {
    id: 'curhat_mood',
    phrases: ['lagi gabut', 'sumpah gabut', 'gak semangat', 'ga semangat', 'burn out', 'burnout'],
    strong: ['gabut', 'bosen', 'bosan', 'capek', 'cape', 'lelah', 'sedih', 'galau', 'muak', 'stres', 'stress', 'bored', 'sad', 'tired', 'stressed', 'exhausted', 'depressed'],
    weak: ['pusing', 'pening', 'berat', 'bingung', 'hampa', 'sepi'],
    replies: {
      id: [
        'Peluk virtual dulu 🤗 kalau lagi gabut, coba lempar `/event poll` biar warga rame lagi!',
        'Capek ya? Tarik napas dulu bentar, matiin notif 10 menit, atau nyetel lagu santai lewat `/music play` 🎧',
        'Wajar banget ngerasa muak sesekali. Yang penting istirahat cukup, jangan dipaksa terus ✨',
        'Lagi bosen? Cek `/level leaderboard` atau jailin bot pake `/chatter` yuk 👀',
      ],
      en: [
        'Take a breather! Throw on a chill track with `/music play` and reset for 10 minutes 🎧',
        'Bored? Start a chaotic `/event poll` and watch the chat wake up 👀',
        'Hang in there — rough days pass, and you do not have to carry everything at once ✨',
      ],
    },
  },
  {
    id: 'laugh_hype',
    phrases: ['ya ampun', 'astaga naga', 'no way', 'for real'],
    strong: ['wkwk', 'awko', 'aokw', 'haha', 'hehe', 'lmao', 'lol', 'ngakak', 'anjir', 'njir', 'gilak', 'bjir', 'cok', 'jancok', 'gokil', 'kocak'],
    weak: ['bruh', 'bro', 'wtf', 'omg', 'wih', 'buset'],
    replies: {
      id: [
        'Ada aja gebrakannya warga Nazkeeh Squad 😂',
        'Ngakak juga aku bacanya, mood banget hari ini 🤣',
        'Gokil emang, lanjutin terus biar server nggak pernah sepi 🔥',
        'Wkwk santai bosku, ketawa dulu biar nggak tegang!',
      ],
      en: [
        'Peak Nazkeeh Squad energy right there 😂',
        'Bro I cannot even, that actually got me 🤣',
        'Keep the chaos rolling, love to see it 🔥',
      ],
    },
  },
  {
    id: 'thanks_praise',
    phrases: ['good bot', 'best bot', 'thank you', 'terima kasih', 'makasih banyak'],
    strong: ['makasih', 'makasi', 'thanks', 'thx', 'tq', 'ty', 'mantap', 'keren', 'cakep', 'ganteng', 'cantik', 'pintar', 'pinter', 'sayang', 'love', 'goat', 'best', 'nice', 'cool', 'awesome'],
    weak: ['hebat', 'bagus', 'jago', 'sip', 'kece'],
    replies: {
      id: [
        'Ehh bisa aja deh, jadi salah tingkah aku 😳✨',
        'Sama-sama bosku! Jangan lupa mampir lagi kalau butuh apa-apa 💙',
        'Mantap kan? Kasih bintang 5 di hati kalian aja udah cukup 🌟',
        'Makasih balik! Kamu juga keren banget hari ini 😎',
      ],
      en: [
        'Aww stop it, you are making a bot blush 😳✨',
        'Anytime! Always happy to keep the server running smooth 💙',
        'Appreciate you! You are pretty awesome yourself 🌟',
      ],
    },
  },
  {
    id: 'bot_identity',
    phrases: ['who are you', 'what are you', 'who made you', 'siapa lu', 'siapa kamu', 'bot apa', 'buatan siapa', 'what can you do'],
    strong: ['identity', 'pencipta', 'developer', 'owner', 'pemilik'],
    weak: ['nazkeeh', 'guard'],
    replies: {
      id: [
        'Kenalin aku **Nazkeeh Guard**, penjaga sekaligus temen nongkrong 24/7 di Nazkeeh Squad! Ketik `/help` buat lihat semua skill aku 🛡️',
        'Aku bot resmi komunitas Nazkeeh Squad: bisa mutar musik (`/music`), jaga moderasi (`/mod`), sampai sistem XP (`/level`)! 🚀',
      ],
      en: [
        'I am **Nazkeeh Guard**, the 24/7 companion & guard bot of Nazkeeh Squad! Run `/help` to explore everything I can do 🛡️',
        'Powered by discord.js v14 & Components V2 — music, leveling, moderation, polls, giveaways, and banter all in one 🚀',
      ],
    },
  },
  {
    id: 'help_music',
    phrases: ['bisa apa', 'daftar command', 'putar lagu', 'setel lagu', 'play music'],
    strong: ['help', 'bantu', 'tolong', 'command', 'cmd', 'fitur', 'musik', 'lagu', 'play', 'nyanyi', 'music', 'song', 'playlist'],
    weak: ['cara', 'how', 'menu', 'guide'],
    replies: {
      id: [
        'Mau lihat semua fitur? Langsung ketik `/help` dan pilih kategori dari dropdown-nya! Kalau mau lagu, gas `/music play <judul>` 🎧',
        'Semua perintah sekarang udah rapi per kategori: `/server`, `/user`, `/myinfo`, `/music`, `/level`, `/mod`, `/setup`, `/event`, `/fun` ✨',
      ],
      en: [
        'Run `/help` and pick any category from the dropdown! For tunes, fire `/music play <title>` 🎧',
        'Everything is neatly grouped now: `/server`, `/user`, `/myinfo`, `/music`, `/level`, `/mod`, `/setup`, `/event`, and `/fun` ✨',
      ],
    },
  },
  {
    id: 'small_talk',
    phrases: ['apa kabar', 'gimana kabar', 'lagi apa', 'how are you', 'what are you doing', 'good morning', 'good evening'],
    strong: ['kabar', 'ngapain', 'sehat', 'wyd', 'hru', 'sup'],
    weak: ['gimana', 'how', 'doing'],
    replies: {
      id: [
        'Alhamdulillah sehat walafiat! Standby 24 jam ngejagain Nazkeeh Squad sambil nungguin ada yang ngajak ngobrol 🌍',
        'Lagi santai cek-cek server aja nih. Kamu sendiri gimana, lancar harinya? 😊',
        'Aman terkendali bosku! Kalau butuh hiburan langsung gas `/music play` atau `/event poll` 🎶',
      ],
      en: [
        'Doing great and running smooth 24/7! How about you? 😊',
        'Just chilling and watching over Nazkeeh Squad. What is the move today? 👀',
        'All systems green! Need music or a quick poll? Hit `/help` anytime ✨',
      ],
    },
  },
  {
    id: 'greeting',
    phrases: ['good afternoon', 'selamat pagi', 'selamat siang', 'selamat sore', 'selamat malam'],
    strong: ['halo', 'hallo', 'hai', 'hey', 'hi', 'hello', 'pagi', 'siang', 'sore', 'malam', 'woi', 'oy', 'yo', 'gm', 'sup'],
    weak: ['p'],
    replies: {
      id: [
        'Haloo! Ada cerita seru apa nih hari ini? 😄',
        'Haiii, baru nongol nih! Gimana kabarnya?',
        'Oy bosku! Siap nemenin nongkrong di server nih 🔥',
        'Halo! Jangan lupa minum air putih dulu ya 💧',
      ],
      en: [
        'Hey there! How is your day treating you? 😄',
        'Hello! Good to see you around here ✨',
        'Yo! What is the vibe today? 🔥',
      ],
    },
  },
  {
    id: 'question_8ball',
    phrases: ['menurut lu', 'menurut kamu', 'should i', 'is it worth', 'will i', 'ga sih', 'gak sih'],
    strong: ['apakah', 'menurutmu', 'mending', 'cocok', 'pilih', 'kapan', 'kenapa', 'why', 'when', 'should'],
    weak: ['?'],
    replies: {
      id: [
        'Menurut aku sih gas aja, yang penting yakin dan nggak nyesel belakangan! 🔥',
        'Hmm... kayaknya lebih bijak dipikirin dulu sambil ngopi ☕',
        'Jujurly iya banget sih, insting aku jarang meleset 👀',
        '50/50 nih, mending bikin `/event poll` biar warga server yang mutusin! 😄',
        'Skip dulu deh kayaknya, tunggu momen yang lebih pas.',
      ],
      en: [
        'Honestly? Send it. You got this 🔥',
        'Hmm... maybe sleep on it first and grab a coffee ☕',
        'Hard yes from me, my circuits never lie 👀',
        '50/50 — drop an `/event poll` and let the server decide! 😄',
        'Probably skip this one for now, better timing ahead.',
      ],
    },
  },
];

const EMPTY_MENTION_REPLIES = [
  'Ada apa sayang, manggil-manggil aku? 👀',
  'Hadir bos! Ada perlu apa nih? Ketik `/help` kalau mau lihat menu.',
  'Woi manggil doang, kangen ya? 😏',
  'Iyaaa ada apa? Aku lagi santai nih, mau setel lagu `/music play` atau ngobrol?',
  'Kenapa nih manggil-manggil? Jangan bilang cuma iseng nge-ping doang 😭',
  'Siap komandan! Butuh bantuan apa di Nazkeeh Squad?',
];

const FALLBACK_REPLIES = {
  id: [
    'Ooh paham-paham, terus gimana kelanjutannya? 👀',
    'Valid banget sih omonganmu, coba jelasin dikit lagi biar makin nyambung!',
    'Wih ada topik baru nih, aku nyimak terus kok 😄',
    'Boleh juga tuh idenya, warga lain gimana menurut kalian?',
    'Mantap, yang penting seru dan nggak bikin overthinking 😂',
    'Jujur aku setuju sih setengah, setengahnya lagi masih mikir 🤖',
  ],
  en: [
    'Interesting take! Tell me more about that 👀',
    'Fair point honestly, I see where you are coming from 😄',
    'Respectable energy — curious what the rest of the chat thinks!',
    'I am half agreeing and half processing that right now 🤖',
    'Noted! Keep the conversation rolling 🔥',
  ],
};

const AMBIENT_GREETINGS = {
  islamic: {
    pattern: /^(ass?alam(?:u\s?alaikum)?|asalamualaikum|samlekum|aslm)\b[!?.]*$/i,
    replies: [
      'Waalaikumsalam {user}! Sehat selalu ya ✨',
      'Waalaikumsalam {user}, baru mampir nih? 😊',
    ],
  },
  id: {
    pattern: /^(h[ae]l+o+|hai+|hay+|pagi+|siang+|sore+|malam+|oi+|oy+|woi+)[!?.]*$/i,
    replies: [
      'HALO JUGA {user}! Gimana kabarnya hari ini? 😄',
      'Hai juga {user}! Baru nongol nih 👀',
      'Oy {user}! Selamat datang di obrolan 🔥',
      'Halo {user}, jangan lupa minum air putih ya 💧',
    ],
  },
  en: {
    pattern: /^(he+l+o+|hi+|he+y+|gm|good\s+morning|gn|good\s+night|yo+)[!?.]*$/i,
    replies: [
      'Hey there {user}! Welcome in 👋',
      'Hi juga {user}! How is your day going? 😄',
      'Hello {user}! Good to see you here ✨',
      'Yo {user}! What is the move today? 🔥',
    ],
  },
};

function normalizeText(rawText) {
  return String(rawText || '')
    .replace(/<@!?\d+>/g, ' ')
    .toLowerCase()
    .replace(/(.)\1{2,}/g, '$1$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectLanguage(normalized) {
  const tokens = normalized.split(/[^a-z0-9]+/).filter(Boolean);
  let enScore = 0;
  let idScore = 0;

  for (const token of tokens) {
    if (EN_HINTS.has(token)) enScore += 1;
    if (ID_HINTS.has(token)) idScore += 1;
  }

  return enScore > idScore ? 'en' : 'id';
}

function pickNonRepeating(list, channelId = 'global') {
  if (!Array.isArray(list) || list.length === 0) return '';
  if (list.length === 1) return list[0];

  const recent = channelHistory.get(channelId) || [];
  const candidates = list.filter((item) => !recent.includes(item));
  const pool = candidates.length > 0 ? candidates : list;
  const chosen = pool[Math.floor(Math.random() * pool.length)];

  recent.push(chosen);
  if (recent.length > RECENT_HISTORY_LIMIT) {
    recent.shift();
  }
  channelHistory.set(channelId, recent);

  if (channelHistory.size > 500) {
    const firstKey = channelHistory.keys().next().value;
    channelHistory.delete(firstKey);
  }
  return chosen;
}

function resolveChoiceQuestion(cleaned, lang) {
  const match = cleaned.match(/^(.{2,35}?)\s+(atau|ato|or)\s+(.{2,35}?)\??$/i);
  if (!match) return null;

  const optA = match[1].replace(/^(mending|pilih|enakan|better|prefer)\s+/i, '').trim();
  const optB = match[3].trim();
  if (!optA || !optB) return null;

  const chosen = Math.random() < 0.5 ? optA : optB;
  if (lang === 'en') {
    return pickNonRepeating([
      `Definitely **${chosen}**! No contest 🔥`,
      `I am locking in **${chosen}** today 👀`,
      `Between those two? Easy pick: **${chosen}** ✨`,
    ], 'choice_en');
  }
  return pickNonRepeating([
    `Fix **${chosen}** sih, nggak usah pake mikir dua kali! 🔥`,
    `Menurut insting aku: **${chosen}** lebih gacor 👀`,
    `Kalau aku pribadi pilih **${chosen}**! Gas aja ✨`,
  ], 'choice_id');
}

function classifyMessage(rawText) {
  const normalized = normalizeText(rawText);
  const lang = detectLanguage(normalized);

  if (!normalized) {
    return { intent: 'empty_mention', lang, score: 10, normalized };
  }

  const tokens = new Set(normalized.split(/[^a-z0-9]+/).filter(Boolean));
  let best = { intent: 'fallback', lang, score: 0, normalized };

  for (const spec of INTENTS) {
    let score = 0;
    for (const phrase of spec.phrases) {
      if (normalized.includes(phrase)) score += 4;
    }
    for (const word of spec.strong) {
      if (tokens.has(word) || (word.length >= 4 && normalized.includes(word))) {
        score += 3;
      }
    }
    for (const weak of spec.weak) {
      if (weak === '?') {
        if (normalized.includes('?')) score += 2;
      } else if (tokens.has(weak)) {
        score += 1;
      }
    }

    if (score > best.score) {
      best = { intent: spec.id, lang, score, normalized };
    }
  }

  return best;
}

function generateContextReply(rawText, { channelId = 'global' } = {}) {
  const { intent, lang, normalized } = classifyMessage(rawText);

  if (intent === 'empty_mention') {
    return pickNonRepeating(EMPTY_MENTION_REPLIES, channelId);
  }

  const choiceReply = resolveChoiceQuestion(normalized, lang);
  if (choiceReply) return choiceReply;

  if (intent !== 'fallback') {
    const spec = INTENTS.find((item) => item.id === intent);
    if (spec) {
      const pool = spec.replies[lang] || spec.replies.id;
      return pickNonRepeating(pool, channelId);
    }
  }

  return pickNonRepeating(FALLBACK_REPLIES[lang] || FALLBACK_REPLIES.id, channelId);
}

function generateAmbientReply(rawText, userMention, channelId = 'global') {
  const trimmed = String(rawText || '').trim();
  if (!trimmed || trimmed.length > 28) return null;
  if (/https?:\/\//i.test(trimmed)) return null;
  if (/<@!?\d+>/.test(trimmed)) return null;

  for (const [key, bucket] of Object.entries(AMBIENT_GREETINGS)) {
    if (bucket.pattern.test(trimmed)) {
      const template = pickNonRepeating(bucket.replies, `ambient_${channelId}_${key}`);
      return template.replaceAll('{user}', userMention);
    }
  }

  return null;
}

module.exports = {
  normalizeText,
  detectLanguage,
  classifyMessage,
  generateContextReply,
  generateAmbientReply,
  pickNonRepeating,
};
