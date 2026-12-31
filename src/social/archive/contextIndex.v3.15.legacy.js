// Archived snapshot of src/social/contextIndex.js (v3.15.1 polite/classic tone)
// Kept for reference in case the original phrasing is ever needed again.

'use strict';

const RECENT_HISTORY_LIMIT = 6;
const MIN_MATCH_SCORE = 3;
const channelHistory = new Map();

const EN_HINTS = new Set([
  'hello', 'hey', 'hi', 'gm', 'gn', 'good', 'morning', 'night', 'evening', 'afternoon',
  'how', 'are', 'you', 'what', 'who', 'why', 'when', 'where', 'can', 'could', 'should',
  'would', 'please', 'thanks', 'thank', 'thx', 'sorry', 'stupid', 'dumb', 'trash',
  'shut', 'up', 'useless', 'mid', 'boring', 'bored', 'tired', 'sleep', 'sleepy', 'hungry',
  'food', 'coffee', 'eat', 'homework', 'thesis', 'exam', 'study', 'assignment', 'deadline',
  'game', 'play', 'music', 'song', 'help', 'bot', 'bro', 'dude', 'lol', 'lmao', 'fr',
  'frfr', 'ong', 'actually', 'really', 'maybe', 'love', 'goat', 'goated', 'best', 'nice',
  'cool', 'sad', 'stressed', 'wyd', 'hru', 'or', 'your', 'me', 'my', 'im', 'is', 'am',
  'do', 'dont', 'not', 'money', 'broke', 'salary', 'rich', 'expensive', 'code', 'coding',
  'error', 'bug', 'deploy', 'weather', 'rain', 'hot', 'cold', 'traffic', 'anime', 'movie',
  'bye', 'brb', 'gtg', 'cya', 'goodbye', 'forgive', 'cute', 'single', 'dating', 'crush',
  'stfu', 'sybau', 'syfm', 'gtfo', 'wtf', 'dumbass', 'idiot', 'moron', 'garbage',
  'annoying', 'ugly', 'ratio', 'bozo', 'clown', 'corny', 'cooked', 'washed', 'fraud',
  'bum', 'weirdo', 'loser', 'simp', 'incel', 'karen', 'boomer', 'brainrot', 'chopped',
  'tweaking', 'tripping', 'yapping', 'yap', 'yapper', 'rekt', 'fuck', 'fucking', 'fck',
  'shit', 'bullshit', 'bitch', 'asshole', 'dick', 'bastard', 'cunt', 'pussy', 'sucks',
  'pathetic', 'lame', 'cappin', 'sigma', 'aura', 'mewing', 'gyatt', 'rizz', 'rizzler',
  'skibidi', 'bussin', 'deadass', 'slay', 'peak', 'cinema', 'glazing', 'glaze', 'based',
  'sus', 'sussy', 'sheesh', 'lowkey', 'highkey', 'nonchalant', 'performative', 'mog',
  'mogging', 'looksmaxxing', 'icl', 'pmo', 'unc', 'twin', 'delulu', 'situationship',
  'roast', 'insult', 'curse', 'swear', 'disappointed', 'weak', 'mean', 'rude', 'toxic',
]);

const ID_HINTS = new Set([
  'halo', 'hallo', 'hai', 'pagi', 'siang', 'sore', 'malam', 'woi', 'oy', 'bang', 'bro',
  'apa', 'siapa', 'kenapa', 'kapan', 'dimana', 'gimana', 'bisa', 'ga', 'gak', 'nggak',
  'engga', 'kaga', 'dong', 'sih', 'nih', 'deh', 'ya', 'yah', 'yuk', 'gas', 'kuy',
  'makasih', 'makasi', 'celek', 'jelek', 'apasi', 'apasih', 'berisik', 'brisik', 'bacot',
  'bcot', 'cocot', 'nyocot', 'diem', 'bungkam', 'gebukin', 'bego', 'bodoh', 'tolol',
  'goblok', 'goblog', 'dongo', 'dungu', 'oon', 'pekok', 'geblek', 'sinting', 'sarap',
  'edan', 'anjing', 'anj', 'anjg', 'njing', 'bangsat', 'bgst', 'bgsd', 'bajingan',
  'keparat', 'brengsek', 'kampret', 'tai', 'taik', 'tae', 'kontol', 'kntl', 'ktl',
  'memek', 'mmk', 'peler', 'jembut', 'ngentot', 'ngentod', 'jancok', 'jancuk', 'cuk',
  'cok', 'asu', 'matamu', 'ndasmu', 'puki', 'pukimak', 'pantek', 'sundala', 'kimak',
  'babi', 'monyet', 'setan', 'iblis', 'laknat', 'cupu', 'ampas', 'burik', 'bapuk',
  'beban', 'skripsi', 'uas', 'uts', 'metopen', 'tugas', 'dosen', 'magang', 'revisi',
  'kuliah', 'emoh', 'mabar', 'turu', 'ngantuk', 'tidur', 'begadang', 'laper', 'lapar',
  'makan', 'kopi', 'ngopi', 'mie', 'indomie', 'gabut', 'bosen', 'bosan', 'capek', 'cape',
  'lelah', 'sedih', 'galau', 'muak', 'stres', 'ngakak', 'wkwk', 'njir', 'anjir', 'gilak',
  'bjir', 'lu', 'elu', 'gw', 'gue', 'aku', 'kamu', 'dia', 'atau', 'ato', 'mending',
  'menurutmu', 'apakah', 'sayang', 'keren', 'mantap', 'cakep', 'ganteng', 'lagu', 'musik',
  'bantu', 'tolong', 'sehat', 'kabar', 'ngapain', 'lagi', 'duit', 'uang', 'bokek',
  'miskin', 'gajian', 'utang', 'pinjol', 'ngoding', 'kerja', 'kantor', 'lembur', 'hujan',
  'panas', 'gerah', 'dingin', 'macet', 'pacar', 'gebetan', 'jomblo', 'bucin', 'pdkt',
  'mantan', 'kangen', 'maaf', 'sori', 'khilaf', 'dadah', 'pamit', 'cabut', 'duluan',
  'punten', 'permisi', 'gombal', 'manis', 'imut', 'lucu', 'gemes', 'nikahin', 'jadian',
  'gacor', 'menyala', 'abangkuh', 'abangku', 'slebew', 'ygy', 'tbl', 'spill', 'gercep',
  'satset', 'stecu', 'velocity', 'mantul', 'gokil', 'kocak', 'anjay', 'njay', 'buset',
  'bengek', 'salting', 'gemoy', 'sabi', 'kane', 'goks', 'riil', 'rill', 'valid', 'fakta',
  'halu', 'baper', 'caper', 'pansos', 'alay', 'norak', 'katro', 'jamet', 'bocil', 'badut',
  'gaje', 'anomali', 'skizo', 'lebay', 'julid', 'nyinyir', 'cepu', 'carmuk', 'zonk',
  'coba', 'kasar', 'kecewa', 'payah', 'dih', 'ngegas', 'maki', 'hina', 'jorok', 'toksik',
]);

const CASUAL_PING_WORDS = new Set([
  'p', 'pp', 'oy', 'oi', 'woi', 'woy', 'eh', 'hei', 'hey', 'cuy', 'bro', 'ngab',
  'min', 'bot', 'tes', 'test', 'ping', 'halo', 'hai', 'yo', 'yow', 'bang', 'kak', 'sis',
]);

const SHORT_PING_REPLIES = {
  id: [
    'Kenapa sih manggil-manggil aku? 👀',
    'Ada apa sayang, manggil-manggil aku? 😏',
    'Woi manggil doang, kangen ya? 😭',
    'Panggil terus, emang aku satpam komplek? (iya sih, Nazkeeh Guard) 🛡️',
    'Dipanggil-panggil mulu, ada gosip panas kah? 👀',
    'Iyaaa hadir! Mau ngobrol atau setel musik `/music play` nih? 🎧',
    'Nge-ping doang nih? Bilang aja butuh temen ngobrol 😄',
    'Siap komandan! Ada perintah apa di Nazkeeh Squad?',
    'Hadir bosku! Kalau cuma iseng tes doang, aku masih hidup kok 24/7 ⚡',
    'Apasih manggil-manggil, sini cerita dulu biar nggak gabut! ✨',
  ],
  en: [
    'Why do you keep calling me? 👀',
    'Yes? You rang — miss me already? 😏',
    'Present and on duty 24/7! What do you need? 🛡️',
    'Just pinging me to make sure I am awake? Still alive and kicking ⚡',
    'Say the word! Need music (`/music play`) or just bored? 🎧',
  ],
};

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
      'jangan berisik', 'gak guna', 'ga guna', 'gak jelas', 'ga jelas', 'sok asik',
      'cari muka', 'bot ampas', 'bot jelek', 'kocak gaming', 'bau bawang', 'no life',
      'pick me', 'skill issue', 'touch grass', 'who asked', 'nobody asked', 'didnt ask',
      'cry about it', 'womp womp', 'stop yapping', 'l take', 'bad take', 'negative aura',
      'minus aura', 'bot diff', 'ts pmo',
    ],
    strong: [
      'nyocot', 'bacot', 'bcot', 'cocot', 'celek', 'jelek', 'burik', 'bapuk', 'ampas',
      'cupu', 'beban', 'bloon', 'bego', 'bodoh', 'tolol', 'goblok', 'goblog', 'dongo',
      'dungu', 'oon', 'pekok', 'geblek', 'sinting', 'sarap', 'edan', 'anjing', 'anj',
      'anjg', 'njing', 'bangsat', 'bgst', 'bgsd', 'bajingan', 'keparat', 'brengsek',
      'kampret', 'tai', 'taik', 'tae', 'kontol', 'kntl', 'ktl', 'memek', 'mmk', 'peler',
      'jembut', 'ngentot', 'ngentod', 'jancok', 'jancuk', 'cuk', 'cok', 'asu', 'matamu',
      'ndasmu', 'puki', 'pukimak', 'pantek', 'sundala', 'kimak', 'babi', 'monyet', 'setan',
      'iblis', 'laknat', 'berisik', 'brisik', 'diem', 'bungkam', 'gebukin', 'apasi',
      'apasih', 'sokap', 'pansos', 'caper', 'pickme', 'alay', 'norak', 'katro', 'jamet',
      'bocil', 'badut', 'halu', 'delulu', 'cringe', 'gaje', 'anomali', 'skizo', 'schizo',
      'npc', 'cacat', 'sampah', 'ngawur', 'ngaco', 'sksd', 'lebay', 'julid', 'nyinyir',
      'cepu', 'munafik', 'carmuk', 'zonk', 'flop', 'noob',
      'stfu', 'sybau', 'syfm', 'gtfo', 'wtf', 'dumbass', 'idiot', 'moron', 'stupid',
      'dumb', 'trash', 'garbage', 'useless', 'annoying', 'ugly', 'mid', 'ratio', 'bozo',
      'clown', 'corny', 'cooked', 'washed', 'fraud', 'bum', 'weirdo', 'loser', 'simp',
      'incel', 'karen', 'boomer', 'brainrot', 'chopped', 'tweaking', 'tripping', 'yapping',
      'yap', 'yapper', 'rekt', 'fuck', 'fucking', 'fck', 'shit', 'bullshit', 'bitch',
      'asshole', 'dick', 'bastard', 'cunt', 'pussy', 'sucks', 'pathetic', 'lame', 'cappin',
    ],
    weak: ['salah', 'parah', 'nyebelin', 'nyeselin'],
    replies: {
      id: [
        'Ehh santai dong, sensitif amat lagi belum ngopi ya? ☕😏',
        'Woi dibilang gitu, ngaca dulu sebelum ngetik 😭',
        'Apasi apasi, aku tuh lagi kerja rodi 24 jam di server ini loh! 😤',
        'Duh kalau aku berisik, nanti server ini sepi kayak hati yang nungguin chat balasan 💀',
        'Mulutnya dijaga dikit bosku, abis kena revisi atau kalah ranked nih? 👀',
        'Jangan digebukin dong, aku cuma bot tak berdosa yang nyari makan dari listrik 🥲',
        'Minus aura banget ngajak ribut sama bot 24/7 💀',
        'Berani-beraninya ngatain aku, mau aku muter lagu galau 3 jam nonstop? 🎧',
      ],
      en: [
        'Easy there! Did someone skip their morning coffee? ☕😏',
        'Bold words from someone beefing with a 24/7 Discord bot 💀',
        'Negative aura behavior tbh, go touch some grass 👀',
        'Sounds like a massive skill issue right there 😭',
        'Bro woke up and chose violence against a harmless bot 😤',
      ],
    },
  },
  {
    id: 'slang_vibes_hype',
    phrases: [
      'ilmu padi', 'menyala abangkuh', 'valid no debat', 'no debat', 'no cap',
      'let him cook', 'bro cooked', 'absolute cinema', 'aura farming', 'fanum tax',
      'canon event', 'roman empire', 'locked in', 'lock in', 'type shit', 'six seven',
      'hits different', 'rent free', 'main character', 'plot twist', 'vibe check',
      'it is what it is', 'stelan cuek', 'cek ombak', 'sat set', 'takut banget loh',
      'cukup tau', 'ya ampun', 'astaga naga', 'no way', 'for real',
    ],
    strong: [
      'gacor', 'menyala', 'abangkuh', 'abangku', 'slebew', 'ygy', 'tbl', 'spill',
      'gercep', 'satset', 'stecu', 'velocity', 'sigma', 'aura', 'mewing', 'gyatt',
      'rizz', 'rizzler', 'skibidi', 'bussin', 'ong', 'fr', 'frfr', 'deadass', 'slay',
      'peak', 'cinema', 'glazing', 'glaze', 'based', 'goated', 'goat', 'sus', 'sussy',
      'sheesh', 'lowkey', 'highkey', 'nonchalant', 'performative', 'mog', 'mogging',
      'looksmaxxing', 'icl', 'pmo', 'unc', 'twin', 'mantul', 'gokil', 'kocak', 'anjay',
      'anjir', 'njir', 'bjir', 'njay', 'buset', 'wkwk', 'awok', 'awokwok', 'awko',
      'aokw', 'ngakak', 'bengek', 'salting', 'gemoy', 'sabi', 'kane', 'goks', 'riil',
      'rill', 'valid', 'fakta', 'haha', 'hehe', 'lmao', 'lol', 'gilak',
    ],
    weak: ['bruh', 'bro', 'omg', 'wih'],
    replies: {
      id: [
        'Menyala abangkuh! Tetap ilmu padi bosku 🔥',
        'Valid no debat sih, aura positifnya kerasa sampe server sebelah ✨',
        'Ada aja gebrakannya warga Nazkeeh Squad 😂',
        'Gacor kang! Lanjutin terus biar server nggak pernah sepi 🤣',
        'Wkwk santai bosku, ketawa dulu biar nggak tegang!',
      ],
      en: [
        'Absolute cinema right there, keep cooking 🔥',
        'Locked in! Massive aura farm detected ✨',
        'Peak Nazkeeh Squad energy, no cap 😂',
        'Real ones know — valid take frfr 🤣',
      ],
    },
  },
  {
    id: 'love_bucin',
    phrases: [
      'belum move on', 'move on', 'lagi kangen', 'suka sama', 'fall in love',
      'miss you', 'red flag', 'green flag', 'love bombing', 'breadcrumbing',
    ],
    strong: [
      'pacar', 'gebetan', 'crush', 'jomblo', 'nikah', 'bucin', 'pdkt', 'mantan',
      'ditolak', 'ghosting', 'kangen', 'cinta', 'single', 'dating', 'heartbroken',
      'ex', 'situationship', 'friendzone', 'hts', 'ttm', 'fwb', 'sadboi', 'sadgirl',
      'galmov', 'clbk', 'php', 'toxic',
    ],
    weak: ['hati', 'rindu', 'baper', 'chat'],
    replies: {
      id: [
        'Waduh bahas mantan/gebetan nih? Jangan lupa minum air putih biar nggak dehidrasi nangis 😭',
        'Kalau di-ghosting yaudah ikhlasin, mending gas mabar daripada nungguin notif nggak pasti 💀',
        'Cie bucin! Yang penting jangan sampai tugas/skripsi terbengkalai gara-gara cinta 👀',
        'Jomblo itu bukan kutukan, itu mode hemat energi & saldo buat jajan ☕',
        'Red flag tuh bukan buat dikoleksi bosku, kabur sebelum baper dalam 😌',
      ],
      en: [
        'Do not text your ex at this hour, I am begging you 💀',
        'If they are ghosting you, queue up a game and move on like a legend 🔥',
        'Situationships drain aura — protect your peace 😌',
        'Single just means full focus mode and zero drama ✨',
      ],
    },
  },
  {
    id: 'money_broke',
    phrases: ['tanggal tua', 'dompet tipis', 'gaji habis', 'butuh duit', 'low budget', 'girl math', 'boy math'],
    strong: [
      'duit', 'uang', 'bokek', 'miskin', 'kaya', 'gajian', 'utang', 'pinjol', 'paylater',
      'diskon', 'promo', 'mahal', 'saldo', 'kere', 'boncos', 'cuan', 'fomo',
      'broke', 'money', 'salary', 'rich', 'expensive', 'payday', 'budget',
    ],
    weak: ['beli', 'harga', 'bayar', 'gratis', 'bonus'],
    replies: {
      id: [
        'Tanggal tua emang keras bosku, mari berdoa semoga promo ongkir tetap abadi 🙏',
        'Sama kok, dompet aku juga isinya cuma token Discord doang 😭',
        'Jauh-jauh dari pinjol & paylater ya! Mending masak Indomie dulu sambil nunggu gajian 🍜',
        'Boncos dikit gapapa asal bukan tiap hari, tahan dulu FOMO-nya 👀',
      ],
      en: [
        'Broke era hits hard, stay strong until payday 🙏',
        'Same here — my wallet is literally just Discord tokens and hope 😭',
        'Skip the impulse buy today and thank yourself next week 👀',
      ],
    },
  },
  {
    id: 'work_coding',
    phrases: ['benerin bug', 'deploy gagal', 'server down', 'merge conflict', 'fix bug', 'quiet quitting'],
    strong: [
      'ngoding', 'coding', 'code', 'error', 'bug', 'deploy', 'linux', 'docker',
      'git', 'kerja', 'kantor', 'lembur', 'meeting', 'wfh', 'wfo', 'debug', 'crash',
      'api', 'database', 'programming', 'commit', 'push', 'repo', 'chatgpt', 'copilot',
      'vibecoding', 'deadline', 'sprint', 'scrum', 'burnout',
    ],
    weak: ['dev', 'server', 'script', 'terminal', 'log'],
    replies: {
      id: [
        'Classic dev life: "di lokal jalan kok, pas deploy malah nangis" 💀',
        'Cek log dulu, tarik napas, terus `git diff`. Jangan langsung `rm -rf` ya 😭',
        'Lembur ngoding? Jangan lupa commit dulu sebelum mata merem ☕💻',
        'Bug itu bukan kesalahan, itu fitur rahasia yang belum terdokumentasi 😌',
      ],
      en: [
        'Classic "works on my machine" energy right there 💀',
        'Step back, read the actual error log, grab coffee, then ship it ☕💻',
        'Remember to commit before your brain enters sleep mode!',
      ],
    },
  },
  {
    id: 'kuliah_tugas',
    phrases: ['kerja kelompok', 'revisi dosen', 'besok skripsi', 'besok magang', 'ngerjain metopen', 'tugas kuliah'],
    strong: [
      'skripsi', 'uas', 'uts', 'metopen', 'tugas', 'dosen', 'magang', 'revisi',
      'kuliah', 'praktikum', 'makalah', 'jurnal', 'proposal', 'emoh', 'sempro',
      'sidang', 'krs', 'ukm', 'sks',
      'thesis', 'exam', 'homework', 'assignment', 'study', 'studying', 'lecture', 'professor',
    ],
    weak: ['nilai', 'kampus', 'kelas', 'ujian', 'bab'],
    replies: {
      id: [
        'Jujur aku bukan joki tugas, tapi kalau butuh ditemenin ngerjain sambil nyetel musik `/music` gas banget 🎧',
        'Metopen/skripsi tuh memang musuh abadi mahasiswa, cicil 1 paragraf dulu biar nggak meledak pas H-1 💀',
        'Semangat UAS/skripsinya! Jangan cuma bilang "emoh", nanti dosennya ikut sedih 😭',
        'Revisi boleh datang silih berganti, yang penting mental tetap baja bosku! 🔥',
      ],
      en: [
        'I cannot write your thesis for you, but I can drop a focus playlist with `/music` 🎧',
        'Deadlines are temporary, surviving the semester is legendary. Knock out one small section first! 💪',
        'Academic comeback starts right after you stop scrolling Discord 👀',
      ],
    },
  },
  {
    id: 'weather_vibes',
    phrases: ['hujan deras', 'panas banget', 'macet banget', 'cuaca hari ini'],
    strong: ['hujan', 'panas', 'gerah', 'dingin', 'mendung', 'banjir', 'macet', 'rain', 'hot', 'cold', 'weather', 'traffic'],
    weak: ['angin', 'ujan', 'adem', 'storm'],
    replies: {
      id: [
        'Hujan-hujan gini paling enak rebahan sambil dengerin lagu chill lewat `/music` 🌧️🎧',
        'Panas/gerah banget? Minimal nyalain kipas + minum es dulu biar nggak meleleh 🧊',
        'Hati-hati di jalan kalau macet/hujan! Jangan ngebut ya bosku 🛵',
      ],
      en: [
        'Rainy weather + chill music (`/music`) is undefeated 🌧️🎧',
        'Stay hydrated out there and keep cool 🧊',
        'Hope traffic clears up soon — hang tight!',
      ],
    },
  },
  {
    id: 'anime_music',
    phrases: ['nonton anime', 'nonton film', 'dengerin lagu', 'rekomendasi anime', 'k-pop', 'j-pop'],
    strong: [
      'anime', 'manga', 'wibu', 'waifu', 'husbu', 'radwimps', 'jpop', 'kpop',
      'itzy', 'spotify', 'konser', 'nonton', 'film', 'drakor', 'movie', 'series', 'ost',
      'manhwa', 'webtoon', 'cosplay', 'idol',
    ],
    weak: ['ep', 'episode', 'season', 'lagu', 'bias'],
    replies: {
      id: [
        'Wih selera musik/tontonannya mantap nih! Gas putar OST favorit pakai `/music` 🎶',
        'Maraton anime/drakor malam ini? Pastikan cemilan dan charger udah standby 🍿',
        'Nggak ada salahnya jadi wibu/fans K-Pop selama bahagia dan nggak ganggu orang 🔥',
      ],
      en: [
        'Impeccable taste! Throw the OST on with `/music` 🎶',
        'Binge-watching session? Snacks + water + headphones = perfection 🍿',
        'Drop your favorite track into `/music` and vibe with the squad 🔥',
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
      'troll', 'afk', 'feeder', 'hardstuck', 'smurf', 'meta', 'nerf', 'buff', 'mlbb',
      'epep', 'ff', 'pubg', 'dota', 'cs2',
    ],
    weak: ['main', 'tim', 'party', 'vc', 'room', 'server', 'update', 'patch'],
    replies: {
      id: [
        'Gas mabar! Jangan lupa masuk VC dulu, aku siap nemenin pakai `/music` biar aim makin gacor 🎯',
        'Lose streak? Salahin server, salahin lag, pokoknya jangan salahin diri sendiri dulu 😌',
        'Semoga gacha berikutnya nggak ampas dan dapet early pity! ✨',
        'Nongkrong di Room VC dulu lah, siapa tahu ada yang mau nge-carry nih 🔥',
      ],
      en: [
        'Queue up! Jump in VC and fire `/music` for that +10% aim buff 🎯',
        'Blame the lag, blame the patch, never blame your own aim 😌',
        'Wishing you early pity and zero disconnects tonight ✨',
      ],
    },
  },
  {
    id: 'sleep_night',
    phrases: ['good night', 'selamat tidur', 'mau tidur', 'belum tidur', 'tidak bisa tidur'],
    strong: ['ngantuk', 'tidur', 'turu', 'begadang', 'insomnia', 'sleep', 'sleepy', 'gn', 'nap', 'bedtime', 'eepy'],
    weak: ['rebahan', 'lelah', 'malam', 'subuh'],
    replies: {
      id: [
        'Udah ngantuk tuh tanda dari semesta buat turu bosku, jangan scroll terus 😴',
        'Gass tidur! Besok bangun seger biar nggak kayak zombie pas aktivitas 💤',
        'Begadang terus nih? Awas mata panda permanen, istirahat dulu yaa 🌙',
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
    strong: ['laper', 'lapar', 'makan', 'kopi', 'ngopi', 'mie', 'indomie', 'nasgor', 'seblak', 'mixue', 'matcha', 'boba', 'hungry', 'coffee', 'eat', 'food', 'snack', 'tea'],
    weak: ['haus', 'minum', 'teh', 'jajan', 'air'],
    replies: {
      id: [
        'Makan dulu sana! Otak nggak bisa mikir jernih kalau perut konser keroncongan 🍜',
        'Indomie rebus pake telor setengah mateng? Fix nggak ada obat sih 😋',
        'Ngopi boleh, tapi jangan lupa selingi air putih biar ginjal nggak demo 💧☕',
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
    phrases: ['lagi gabut', 'sumpah gabut', 'gak semangat', 'ga semangat', 'burn out', 'burnout', 'mental health', 'overthinking'],
    strong: ['gabut', 'bosen', 'bosan', 'capek', 'cape', 'lelah', 'sedih', 'galau', 'muak', 'stres', 'stress', 'mager', 'males', 'overthink', 'ovt', 'healing', 'fomo', 'jomo', 'bored', 'sad', 'tired', 'stressed', 'exhausted', 'depressed'],
    weak: ['pusing', 'pening', 'berat', 'bingung', 'hampa', 'sepi'],
    replies: {
      id: [
        'Lagi gabut? Lempar `/poll` random atau gas `/game` aja biar chat rame lagi.',
        'Kalau lagi bosen banget, masuk VC terus nyetel `/music play` atau ajak mabar aja.',
        'Capek ya? Tarik napas dulu bentar, matiin notif 10 menit, atau nyetel lagu santai lewat `/music` 🎧',
        'Wajar banget ngerasa muak sesekali. Yang penting istirahat cukup, jangan dipaksa terus ✨',
      ],
      en: [
        'Take a breather! Throw on a chill track with `/music` and reset for 10 minutes 🎧',
        'Bored? Start a chaotic `/poll` or `/game connect4` and watch the chat wake up 👀',
        'Hang in there — rough days pass ✨',
      ],
    },
  },
  {
    id: 'apology_sorry',
    phrases: ['my bad', 'minta maaf', 'mohon maaf', 'maaf ya'],
    strong: ['maaf', 'sorry', 'sori', 'sory', 'ampun', 'khilaf', 'forgive', 'apologize'],
    weak: ['maafin'],
    replies: {
      id: [
        'Santai aja, udah aku maafin kok! Yang penting jangan diulangi sambil senyum-senyum 😌',
        'Aman bosku, bot juga punya hati yang pemaaf nih 💙',
      ],
      en: [
        'All good, forgiven! No hard feelings here 💙',
        'Water under the bridge — we are cool ✨',
      ],
    },
  },
  {
    id: 'farewell_bye',
    phrases: ['see you', 'off dulu', 'cabut dulu', 'pamit dulu', 'got to go'],
    strong: ['dadah', 'bye', 'babay', 'pamit', 'cabut', 'duluan', 'brb', 'gtg', 'cya', 'goodbye'],
    weak: ['off'],
    replies: {
      id: [
        'Dadah! Hati-hati ya, nanti mampir lagi kalau udah santai 👋',
        'Sip cabut dulu, server tetap aku jagain rapi di sini 🛡️',
      ],
      en: [
        'See you later! Take care and come back soon 👋',
        'Catch you on the flip side — I will hold down the fort 🛡️',
      ],
    },
  },
  {
    id: 'compliment_flirt',
    phrases: ['marry me', 'mau jadi pacar', 'nikah yuk', 'jadi pacarku'],
    strong: ['gombal', 'manis', 'imut', 'lucu', 'gemes', 'nikahin', 'jadian', 'cute', 'flirt', 'handsome'],
    weak: ['baper'],
    replies: {
      id: [
        'Waduh bisa aja nih ngegombalnya, hati-hati nanti baper sama baris kode loh 😳',
        'Maaf ya aku cuma setia sama uptime 99.9% di server ini 😏',
      ],
      en: [
        'Careful, keep talking like that and my CPU might overheat 😳',
        'Smooth talker! Too bad I am married to 24/7 uptime 😏',
      ],
    },
  },
  {
    id: 'thanks_praise',
    phrases: ['good bot', 'best bot', 'thank you', 'terima kasih', 'makasih banyak'],
    strong: ['makasih', 'makasi', 'thanks', 'thx', 'tq', 'ty', 'mantap', 'keren', 'cakep', 'ganteng', 'cantik', 'pintar', 'pinter', 'sayang', 'love', 'best', 'nice', 'cool', 'awesome'],
    weak: ['hebat', 'bagus', 'jago', 'sip', 'kece'],
    replies: {
      id: [
        'Ehh bisa aja deh, jadi salah tingkah aku 😳✨',
        'Sama-sama bosku! Jangan lupa mampir lagi kalau butuh apa-apa 💙',
      ],
      en: [
        'Aww stop it, you are making a bot blush 😳✨',
        'Anytime! Always happy to keep the server running smooth 💙',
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
        'Aku bot resmi komunitas Nazkeeh Squad: musik (`/music`), moderasi (`/mod`), XP (`/level`), sampai mini-game (`/game`)! 🚀',
      ],
      en: [
        'I am **Nazkeeh Guard**, the 24/7 companion & guard bot of Nazkeeh Squad! Run `/help` to explore everything I can do 🛡️',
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
        'Mau lihat semua fitur? Langsung ketik `/help` dan pilih kategori dari dropdown-nya! Kalau mau lagu, gas `/music` 🎧',
      ],
      en: [
        'Run `/help` and pick any category from the dropdown! For tunes, fire `/music` 🎧',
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
      ],
      en: [
        'Doing great and running smooth 24/7! How about you? 😊',
        'Just chilling and watching over Nazkeeh Squad. What is the move today? 👀',
      ],
    },
  },
  {
    id: 'greeting',
    phrases: ['good afternoon', 'selamat pagi', 'selamat siang', 'selamat sore', 'selamat malam'],
    strong: ['halo', 'hallo', 'hai', 'hey', 'hi', 'hello', 'pagi', 'siang', 'sore', 'malam', 'woi', 'oy', 'yo', 'gm', 'sup', 'punten', 'permisi'],
    weak: ['p'],
    replies: {
      id: [
        'Haloo! Ada cerita seru apa nih hari ini? 😄',
        'Haiii, baru nongol nih! Gimana kabarnya?',
        'Oy bosku! Siap nemenin nongkrong di server nih 🔥',
      ],
      en: [
        'Hey there! How is your day treating you? 😄',
        'Hello! Good to see you around here ✨',
      ],
    },
  },
  {
    id: 'question_8ball',
    phrases: ['menurut lu', 'menurut kamu', 'should i', 'is it worth', 'will i', 'ga sih', 'gak sih'],
    strong: ['apakah', 'menurutmu', 'mending'],
    weak: [],
    replies: {
      id: [
        'Menurut aku sih gas aja, yang penting yakin dan nggak nyesel belakangan! 🔥',
        'Hmm... kayaknya lebih bijak dipikirin dulu sambil ngopi ☕',
        '50/50 nih, mending bikin `/poll` biar warga server yang mutusin! 😄',
      ],
      en: [
        'Honestly? Send it. You got this 🔥',
        'Hmm... maybe sleep on it first and grab a coffee ☕',
        '50/50 — drop a `/poll` and let the server decide! 😄',
      ],
    },
  },
  {
    id: 'dare_challenge',
    phrases: [
      'coba ngomong kasar', 'ngomong kasar', 'kata kasar', 'coba maki', 'maki aku',
      'maki gue', 'maki gw', 'roast aku', 'roast gue', 'roast gw', 'roast dong',
      'coba roast', 'coba bilang', 'ngomong jorok', 'coba toksik', 'coba toxic',
      'coba marah', 'coba ngegas', 'ngegas dong', 'kasar dong', 'toxic dong',
      'toksik dong', 'hina aku', 'hina gue', 'coba hina', 'gombalin aku', 'gombalin gue',
      'say something mean', 'roast me', 'insult me', 'curse at me', 'swear at me',
      'say a bad word', 'say a swear', 'be toxic', 'be rude', 'trash talk me',
    ],
    strong: ['roast', 'roasting', 'ngegas', 'gombalin', 'kasarin'],
    weak: ['coba', 'kasar', 'jorok', 'maki', 'hina', 'suruh', 'bilang', 'swear', 'curse', 'insult', 'mean', 'toxic', 'toksik'],
    replies: {
      id: [
        'Waduh disuruh ngomong kasar? Aku kan bot sopan, tapi kalau disuruh roasting tipis-tipis sih bisa: tidur dulu sana biar nggak halu 😭',
        'Nggak mau ah, nanti aku di-ban sama moderator sendiri. Tapi jujur, kamu yang paling nekat nantangin bot jam segini 😏',
        'Kata kasar? "Duh... revisi lagi ya?" — tuh udah paling menyakitkan di dunia mahasiswa 💀',
        'Nantangin nih ceritanya? Santai, aku tuh Nazkeeh Guard, bukan bot yang gampang kepancing emosi (tapi bisa sih kalau dipaksa ☕)',
        'Ngomong kasar? Mending aku bilang: "Saldo kamu aman nggak?" Nah kan lebih pedih daripada makian 💸',
        'Eh nggak usah mancing-mancing deh, nanti kalau aku beneran ngegas malah nangis di pojokan 😭',
        'Disuruh toxic padahal aku lagi kalem-kalemnya jagain server. Coba tantang yang lebih seru dikit dong! ⚡',
        'Oke aku coba... *tapi boong*, hatiku terlalu lembut buat ngomong kasar sama member favorit 😊',
      ],
      en: [
        'Asking me to swear? Best I can do is: "your sleep schedule is cooked." Hurt enough? 💀',
        'Nice try, I am not getting myself banned by my own mod team today 😏',
        'Want a roast? Look at your screen time and reflect quietly 😭',
        'I am a polite guard bot — but keep poking me and I might drop a mild reality check ☕',
        'Bold move daring a 24/7 bot to be rude. I choose peace (and light sarcasm) ⚡',
      ],
    },
  },
  {
    id: 'disappointed',
    phrases: [
      'gitu doang', 'cuma gitu', 'cuman gitu', 'yah kecewa', 'ga seru', 'gak seru',
      'nggak seru', 'ga asik', 'gak asik', 'nggak asik', 'kurang greget', 'zonk banget',
      'payah banget', 'lemah banget', 'lemah lu', 'payah lu', 'ah elah', 'alah gitu',
      'thats it', 'that is it', 'so lame', 'not funny', 'weak reply', 'mid reply',
    ],
    strong: ['kecewa', 'payah', 'dih', 'yah', 'yailah', 'alah', 'cih', 'meh', 'disappointed', 'disappointing', 'underwhelming'],
    weak: ['doang', 'seru', 'asik', 'greget', 'lemah', 'weak'],
    replies: {
      id: [
        'Yah jangan kecewa gitu dong, aku lagi pemanasan ini! 😭',
        'Dih ngambek nih ceritanya? Sini aku hibur pakai `/music play` biar adem 🎧',
        'Maaf deh kalau kurang greget, namaku juga Nazkeeh Guard bukan stand-up comedian 😅',
        'Kok kecewa? Ekspektasimu ketinggian kayak deadline dosen nih 👀',
        'Sabar dong bosku, aku masih belajar jadi lebih asik lagi buat squad ini ✨',
        'Gitu doang katanya? Coba kamu duluan yang ngelawak, aku nilai 1–10 nih 😏',
      ],
      en: [
        'Ouch, tough crowd today! Give me a break, I am still warming up 😭',
        'Underwhelmed? Fair enough — throw on a track with `/music play` instead 🎧',
        'Hey, I am a guard bot, not a stand-up comedian 😅',
        'Disappointed already? Expectations were way too high 👀',
      ],
    },
  },
];

const AMBIENT_GREETINGS = {
  islamic: {
    pattern: /^(ass?alam(?:u\s?alaikum)?|asalamualaikum|samlekum|aslm)\b[!?.]*$/i,
    replies: [
      'Waalaikumsalam {user}! Sehat selalu ya ✨',
      'Waalaikumsalam {user}, baru mampir nih? 😊',
    ],
  },
  id: {
    pattern: /^(h[ae]l+o+|hai+|hay+|pagi+|siang+|sore+|malam+|oi+|oy+|woi+|punten+|permisi+|spada+)[!?.]*$/i,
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

const PHRASE_REGEX_CACHE = new Map();

function getPhraseRegex(phrase) {
  let re = PHRASE_REGEX_CACHE.get(phrase);
  if (!re) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    re = new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i');
    PHRASE_REGEX_CACHE.set(phrase, re);
  }
  return re;
}

function normalizeText(rawText) {
  return String(rawText || '')
    .replace(/<@!?\d+>/g, ' ')
    .toLowerCase()
    .replace(/(.)\1{2,}/g, '$1$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function collapseRuns(token) {
  return String(token || '').replace(/(.)\1+/g, '$1');
}

function isShortPing(normalized) {
  if (!normalized) return true;
  const words = normalized.split(/[^a-z0-9]+/).filter(Boolean);
  if (words.length === 0) return true;
  return words.length <= 2 && words.every((w) => CASUAL_PING_WORDS.has(w) || CASUAL_PING_WORDS.has(collapseRuns(w)));
}

const AMBIGUOUS_LOANWORDS = new Set([
  'game', 'play', 'music', 'song', 'help', 'bot', 'bro', 'rank', 'ranked', 'lag',
  'afk', 'meta', 'buff', 'nerf', 'patch', 'update', 'code', 'coding', 'error',
  'bug', 'deploy', 'anime', 'movie', 'coffee', 'food', 'lol', 'lmao', 'nice',
  'cool', 'best', 'sorry', 'thanks', 'thx', 'bye', 'brb', 'gtg', 'gm', 'gn',
  'toxic', 'aura', 'peak', 'sigma', 'rizz', 'sus', 'mid', 'ratio', 'cute',
  'crush', 'single', 'love',
]);

function detectLanguage(normalized) {
  const tokens = normalized.split(/[^a-z0-9]+/).filter(Boolean);
  let enScore = 0;
  let idScore = 0;

  for (const token of tokens) {
    const collapsed = collapseRuns(token);
    if (EN_HINTS.has(token) || EN_HINTS.has(collapsed)) {
      const isLoan = AMBIGUOUS_LOANWORDS.has(token) || AMBIGUOUS_LOANWORDS.has(collapsed);
      enScore += isLoan ? 0.5 : 1;
    }
    if (ID_HINTS.has(token) || ID_HINTS.has(collapsed)) idScore += 1;
  }

  return enScore >= 1 && enScore > idScore ? 'en' : 'id';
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
    return { intent: 'short_ping', lang, score: 10, normalized };
  }

  const rawWords = normalized.split(/[^a-z0-9]+/).filter(Boolean);
  const tokens = new Set(rawWords);
  const collapsedTokens = new Set(rawWords.map(collapseRuns));
  let best = { intent: 'none', lang, score: 0, normalized };

  if (isShortPing(normalized)) {
    return { intent: 'short_ping', lang, score: 5, normalized };
  }

  for (const spec of INTENTS) {
    let score = 0;
    for (const phrase of spec.phrases) {
      if (getPhraseRegex(phrase).test(normalized)) score += 4;
    }
    for (const word of spec.strong) {
      if (tokens.has(word) || collapsedTokens.has(collapseRuns(word))) score += 3;
    }
    if (score > 0) {
      for (const weak of spec.weak) {
        if (tokens.has(weak) || collapsedTokens.has(collapseRuns(weak))) score += 1;
      }
    }

    if (score >= MIN_MATCH_SCORE && score > best.score) {
      best = { intent: spec.id, lang, score, normalized };
    }
  }

  return best;
}

function generateContextReply(rawText, { channelId = 'global' } = {}) {
  const { intent, lang, normalized } = classifyMessage(rawText);

  if (intent === 'short_ping') {
    const pool = SHORT_PING_REPLIES[lang] || SHORT_PING_REPLIES.id;
    return pickNonRepeating(pool, channelId);
  }

  const choiceReply = resolveChoiceQuestion(normalized, lang);
  if (choiceReply) return choiceReply;

  if (intent === 'none') {
    return null;
  }

  const spec = INTENTS.find((item) => item.id === intent);
  if (!spec) return null;
  const pool = spec.replies[lang] || spec.replies.id;
  return pickNonRepeating(pool, channelId);
}

function generateAmbientReply(rawText, userMention, channelId = 'global') {
  const normalized = normalizeText(rawText);
  if (!normalized || normalized.length > 28) return null;
  if (/https?:\/\//i.test(rawText)) return null;
  if (/<@!?\d+>/.test(rawText)) return null;

  for (const [key, bucket] of Object.entries(AMBIENT_GREETINGS)) {
    if (bucket.pattern.test(normalized)) {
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

