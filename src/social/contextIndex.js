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
  'money', 'broke', 'salary', 'rich', 'expensive', 'code', 'coding', 'error', 'bug',
  'deploy', 'weather', 'rain', 'hot', 'cold', 'traffic', 'anime', 'movie', 'bye',
  'brb', 'gtg', 'cya', 'goodbye', 'forgive', 'cute', 'single', 'dating', 'crush',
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
  'tolong', 'sehat', 'kabar', 'ngapain', 'lagi', 'duit', 'uang', 'bokek', 'miskin',
  'gajian', 'utang', 'pinjol', 'ngoding', 'kerja', 'kantor', 'lembur', 'hujan', 'panas',
  'gerah', 'dingin', 'macet', 'pacar', 'gebetan', 'jomblo', 'bucin', 'pdkt', 'mantan',
  'kangen', 'maaf', 'sori', 'khilaf', 'dadah', 'pamit', 'cabut', 'duluan', 'punten',
  'permisi', 'gombal', 'manis', 'imut', 'lucu', 'gemes', 'nikahin', 'jadian',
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
    id: 'love_bucin',
    phrases: ['belum move on', 'move on', 'lagi kangen', 'suka sama', 'fall in love', 'miss you'],
    strong: [
      'pacar', 'gebetan', 'crush', 'jomblo', 'nikah', 'bucin', 'pdkt', 'mantan',
      'ditolak', 'ghosting', 'kangen', 'cinta', 'single', 'dating', 'heartbroken', 'ex',
    ],
    weak: ['hati', 'rindu', 'baper', 'chat'],
    replies: {
      id: [
        'Waduh bahas mantan/gebetan nih? Jangan lupa minum air putih biar nggak dehidrasi nangis 😭',
        'Kalau di-ghosting yaudah ikhlasin, mending gas mabar daripada nungguin notif nggak pasti 💀',
        'Cie bucin! Yang penting jangan sampai tugas/skripsi terbengkalai gara-gara cinta 👀',
        'Jomblo itu bukan kutukan, itu mode hemat energi & saldo buat jajan ☕',
        'Kangen boleh, nge-chat duluan? Pikir-pikir dulu 3x bosku 😌',
      ],
      en: [
        'Do not text your ex at this hour, I am begging you 💀',
        'If they are ghosting you, queue up a game and move on like a legend 🔥',
        'Single just means full focus mode and zero drama 😌',
        'Manifesting healthy vibes and someone who actually replies fast ✨',
      ],
    },
  },
  {
    id: 'money_broke',
    phrases: ['tanggal tua', 'dompet tipis', 'gaji habis', 'butuh duit', 'low budget'],
    strong: [
      'duit', 'uang', 'bokek', 'miskin', 'kaya', 'gajian', 'utang', 'pinjol',
      'diskon', 'promo', 'mahal', 'saldo', 'broke', 'money', 'salary', 'rich', 'expensive',
    ],
    weak: ['beli', 'harga', 'bayar', 'gratis', 'bonus'],
    replies: {
      id: [
        'Tanggal tua emang keras bosku, mari berdoa semoga promo ongkir tetap abadi 🙏',
        'Sama kok, dompet aku juga isinya cuma token Discord doang 😭',
        'Jauh-jauh dari pinjol ya! Mending masak Indomie dulu sambil nunggu gajian 🍜',
        'Kaya raya itu soal mindset... sama isi rekening sih, jujur aja 💀',
        'Jangan lupa nabung dikit-dikit, biar gacha berikutnya nggak bikin nangis 👀',
      ],
      en: [
        'Broke era hits hard, stay strong until payday 🙏',
        'Same here — my wallet is literally just Discord tokens and hope 😭',
        'Skip the impulse buy today and thank yourself next week 👀',
        'Manifesting surprise cash and 90% off sales for you ✨',
      ],
    },
  },
  {
    id: 'work_coding',
    phrases: ['benerin bug', 'deploy gagal', 'server down', 'merge conflict', 'fix bug'],
    strong: [
      'ngoding', 'coding', 'code', 'error', 'bug', 'deploy', 'linux', 'docker',
      'git', 'kerja', 'kantor', 'lembur', 'meeting', 'wfh', 'debug', 'crash',
      'api', 'database', 'programming', 'commit', 'push', 'repo',
    ],
    weak: ['dev', 'server', 'script', 'terminal', 'log'],
    replies: {
      id: [
        'Classic dev life: "di lokal jalan kok, pas deploy malah nangis" 💀',
        'Cek log dulu, tarik napas, terus `git diff`. Jangan langsung `rm -rf` ya 😭',
        'Lembur ngoding? Jangan lupa commit dulu sebelum mata merem ☕💻',
        'Bug itu bukan kesalahan, itu fitur rahasia yang belum terdokumentasi 😌',
        'Semangat kerjanya bosku! Semoga hari ini zero error & zero meeting mendadak ✨',
      ],
      en: [
        'Classic "works on my machine" energy right there 💀',
        'Step back, read the actual error log, grab coffee, then ship it ☕💻',
        'Remember to commit before your brain enters sleep mode!',
        'Zero crashes and smooth deploys manifested for you today 🚀',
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
    id: 'weather_vibes',
    phrases: ['hujan deras', 'panas banget', 'macet banget', 'cuaca hari ini'],
    strong: ['hujan', 'panas', 'gerah', 'dingin', 'mendung', 'banjir', 'macet', 'rain', 'hot', 'cold', 'weather', 'traffic'],
    weak: ['angin', 'ujan', 'adem', 'storm'],
    replies: {
      id: [
        'Hujan-hujan gini paling enak rebahan sambil dengerin lagu chill lewat `/music play` 🌧️🎧',
        'Panas/gerah banget? Minimal nyalain kipas + minum es dulu biar nggak meleleh 🧊',
        'Hati-hati di jalan kalau macet/hujan! Jangan ngebut ya bosku 🛵',
        'Cuaca kayak gini enaknya makan yang anget-anget sambil nongkrong di VC ☕',
      ],
      en: [
        'Rainy weather + chill music (`/music play`) is undefeated 🌧️🎧',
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
    ],
    weak: ['ep', 'episode', 'season', 'lagu', 'idol', 'bias'],
    replies: {
      id: [
        'Wih selera musik/tontonannya mantap nih! Gas putar OST favorit pakai `/music play` 🎶',
        'Maraton anime/drakor malam ini? Pastikan cemilan dan charger udah standby 🍿',
        'Nggak ada salahnya jadi wibu/fans K-Pop selama bahagia dan nggak ganggu orang 🔥',
        'Kalau butuh rekomendasi lagu buat nemenin santai, coba ketik `/music play` sekarang!',
      ],
      en: [
        'Impeccable taste! Throw the OST on with `/music play` 🎶',
        'Binge-watching session? Snacks + water + headphones = perfection 🍿',
        'Drop your favorite track into `/music play` and vibe with the squad 🔥',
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
        'Peluk virtual dulu 🤗 kalau lagi gabut, coba lempar `/poll` biar warga rame lagi!',
        'Capek ya? Tarik napas dulu bentar, matiin notif 10 menit, atau nyetel lagu santai lewat `/music play` 🎧',
        'Wajar banget ngerasa muak sesekali. Yang penting istirahat cukup, jangan dipaksa terus ✨',
        'Lagi bosen? Cek `/level leaderboard` atau jailin bot pake `/chatter` yuk 👀',
      ],
      en: [
        'Take a breather! Throw on a chill track with `/music play` and reset for 10 minutes 🎧',
        'Bored? Start a chaotic `/poll` and watch the chat wake up 👀',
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
    id: 'apology_sorry',
    phrases: ['my bad', 'minta maaf', 'mohon maaf', 'maaf ya'],
    strong: ['maaf', 'sorry', 'sori', 'sory', 'ampun', 'khilaf', 'forgive', 'apologize'],
    weak: ['maafin'],
    replies: {
      id: [
        'Santai aja, udah aku maafin kok! Yang penting jangan diulangi sambil senyum-senyum 😌',
        'Aman bosku, bot juga punya hati yang pemaaf nih 💙',
        'Yaudah nggak apa-apa, traktir XP lewat `/level daily` aja biar impas ✨',
      ],
      en: [
        'All good, forgiven! No hard feelings here 💙',
        'You are fine! Let us pretend that never happened 😌',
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
        'Bye-bye bosku! Jangan lupa istirahat & minum air putih ✨',
      ],
      en: [
        'See you later! Take care and come back soon 👋',
        'Catch you on the flip side — I will hold down the fort 🛡️',
        'Bye! Have a great rest of your day ✨',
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
        'Ehh jangan gitu dong, nanti sirkuit aku overheat! 🔥',
        'Maaf ya aku cuma setia sama uptime 99.9% di server ini 😏',
      ],
      en: [
        'Careful, keep talking like that and my CPU might overheat 😳',
        'Smooth talker! Too bad I am married to 24/7 uptime 😏',
        'Adorable attempt — I will let it slide ✨',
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
        'Semua perintah sekarang udah rapi per kategori: `/bot`, `/server`, `/user`, `/myinfo`, `/music`, `/level`, `/poll`, `/fun`, `/help` (atau prefix `n!help`) ✨',
      ],
      en: [
        'Run `/help` and pick any category from the dropdown! For tunes, fire `/music play <title>` 🎧',
        'Everything is neatly grouped now: `/bot`, `/server`, `/user`, `/myinfo`, `/music`, `/level`, `/poll`, `/fun`, and `/help` (or `n!help`) ✨',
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
        'Aman terkendali bosku! Kalau butuh hiburan langsung gas `/music play` atau `/poll` 🎶',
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
    strong: ['halo', 'hallo', 'hai', 'hey', 'hi', 'hello', 'pagi', 'siang', 'sore', 'malam', 'woi', 'oy', 'yo', 'gm', 'sup', 'punten', 'permisi'],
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
        '50/50 nih, mending bikin `/poll` biar warga server yang mutusin! 😄',
        'Skip dulu deh kayaknya, tunggu momen yang lebih pas.',
      ],
      en: [
        'Honestly? Send it. You got this 🔥',
        'Hmm... maybe sleep on it first and grab a coffee ☕',
        'Hard yes from me, my circuits never lie 👀',
        '50/50 — drop a `/poll` and let the server decide! 😄',
        'Probably skip this one for now, better timing ahead.',
      ],
    },
  },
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

function normalizeText(rawText) {
  return String(rawText || '')
    .replace(/<@!?\d+>/g, ' ')
    .toLowerCase()
    .replace(/(.)\1{2,}/g, '$1$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function estimateSyllables(text) {
  const matches = String(text || '').match(/[aeiouy]+/gi);
  return matches ? matches.length : 0;
}

function isShortPing(normalized, bestScore) {
  if (!normalized) return true;
  const words = normalized.split(/[^a-z0-9]+/).filter(Boolean);
  if (words.length === 0) return true;
  if (words.length <= 2 && words.every((w) => CASUAL_PING_WORDS.has(w))) {
    return true;
  }
  if (bestScore < 3 && words.length <= 2 && (normalized.length <= 14 || estimateSyllables(normalized) <= 3)) {
    return true;
  }
  return false;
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
    return { intent: 'short_ping', lang, score: 10, normalized };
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

  if (isShortPing(normalized, best.score)) {
    return { intent: 'short_ping', lang, score: 5, normalized };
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
