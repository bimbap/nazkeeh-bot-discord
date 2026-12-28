'use strict';

const crypto = require('node:crypto');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

const GAME_TTL_MS = 10 * 60_000;
const MAX_GAMES = 200;
const connect4Games = new Map();
const minesweeperGames = new Map();

function pruneGames(map, now = Date.now()) {
  for (const [id, game] of map.entries()) {
    if (game.expiresAt <= now) map.delete(id);
  }
  while (map.size >= MAX_GAMES) {
    const oldest = map.keys().next().value;
    if (!oldest) break;
    map.delete(oldest);
  }
}

// --- Connect 4 (6 rows x 7 cols) ---
function createConnect4(p1Id, p2Id) {
  const now = Date.now();
  pruneGames(connect4Games, now);
  const id = crypto.randomBytes(4).toString('hex');
  const board = Array.from({ length: 6 }, () => Array(7).fill(0));
  const game = {
    id,
    p1Id,
    p2Id,
    turn: 1, // 1 = p1 (🔴), 2 = p2 (🟡)
    board,
    winner: null, // null | 0 (draw) | 1 | 2
    expiresAt: now + GAME_TTL_MS,
  };
  connect4Games.set(id, game);
  return game;
}

function getConnect4(id) {
  const g = connect4Games.get(id);
  if (!g) return null;
  if (g.expiresAt <= Date.now()) {
    connect4Games.delete(id);
    return null;
  }
  return g;
}

function checkConnect4Winner(board) {
  const dirs = [
    [0, 1],
    [1, 0],
    [1, 1],
    [1, -1],
  ];
  for (let r = 0; r < 6; r += 1) {
    for (let c = 0; c < 7; c += 1) {
      const p = board[r][c];
      if (!p) continue;
      for (const [dr, dc] of dirs) {
        let count = 1;
        for (let i = 1; i < 4; i += 1) {
          const nr = r + dr * i;
          const nc = c + dc * i;
          if (nr < 0 || nr >= 6 || nc < 0 || nc >= 7 || board[nr][nc] !== p) break;
          count += 1;
        }
        if (count === 4) return p;
      }
    }
  }
  const full = board[0].every((cell) => cell !== 0);
  return full ? 0 : null;
}

function dropConnect4(gameId, userId, col) {
  const game = getConnect4(gameId);
  if (!game) return { error: 'This Connect 4 game has expired.' };
  if (game.winner !== null) return { error: 'This game has already ended.' };
  const expectedUser = game.turn === 1 ? game.p1Id : game.p2Id;
  if (userId !== expectedUser) return { error: 'It is not your turn.' };
  if (col < 0 || col > 6) return { error: 'Invalid column.' };

  let placedRow = -1;
  for (let r = 5; r >= 0; r -= 1) {
    if (game.board[r][col] === 0) {
      placedRow = r;
      break;
    }
  }
  if (placedRow < 0) return { error: 'That column is full.' };

  game.board[placedRow][col] = game.turn;
  game.winner = checkConnect4Winner(game.board);
  if (game.winner === null) game.turn = game.turn === 1 ? 2 : 1;
  game.expiresAt = Date.now() + GAME_TTL_MS;
  return { game };
}

function forfeitConnect4(gameId, userId) {
  const game = getConnect4(gameId);
  if (!game) return { error: 'This Connect 4 game has expired.' };
  if (game.winner !== null) return { error: 'This game has already ended.' };
  if (userId !== game.p1Id && userId !== game.p2Id) return { error: 'You are not in this game.' };
  game.winner = userId === game.p1Id ? 2 : 1;
  return { game };
}

function buildConnect4Payload(game) {
  const symbols = { 0: '⚫', 1: '🔴', 2: '🟡' };
  const grid = game.board.map((row) => row.map((v) => symbols[v]).join('')).join('\n');
  const colNums = '1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣7️⃣';
  let statusLine = `Turn: ${game.turn === 1 ? `🔴 <@${game.p1Id}>` : `🟡 <@${game.p2Id}>`}`;
  let color = COLORS.BRAND;
  if (game.winner === 0) {
    statusLine = 'Result: **Draw**';
    color = COLORS.NEUTRAL;
  } else if (game.winner === 1) {
    statusLine = `Winner: 🔴 <@${game.p1Id}>`;
    color = COLORS.SUCCESS;
  } else if (game.winner === 2) {
    statusLine = `Winner: 🟡 <@${game.p2Id}>`;
    color = COLORS.SUCCESS;
  }

  const finished = game.winner !== null;
  const row1 = new ActionRowBuilder().addComponents(
    [0, 1, 2, 3].map((c) =>
      new ButtonBuilder()
        .setCustomId(`c4_col:${game.id}:${c}`)
        .setLabel(`${c + 1}`)
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(finished || game.board[0][c] !== 0)
    )
  );
  const row2 = new ActionRowBuilder().addComponents(
    ...[4, 5, 6].map((c) =>
      new ButtonBuilder()
        .setCustomId(`c4_col:${game.id}:${c}`)
        .setLabel(`${c + 1}`)
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(finished || game.board[0][c] !== 0)
    ),
    new ButtonBuilder()
      .setCustomId(`c4_forfeit:${game.id}`)
      .setLabel('Forfeit')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(finished)
  );

  const container = buildContainer({
    color,
    header: '## Connect 4',
    sections: [statusLine, `${grid}\n${colNums}`],
  });
  return {
    ...v2Payload({ container, actionRows: [row1, row2] }),
    allowedMentions: { parse: [] },
  };
}

// --- Minesweeper (4x4 button grid) ---
function createMinesweeper(ownerId, mineCount = 4) {
  const now = Date.now();
  pruneGames(minesweeperGames, now);
  const id = crypto.randomBytes(4).toString('hex');
  const count = Math.min(7, Math.max(3, Math.floor(Number(mineCount) || 4)));
  const mines = new Set();
  while (mines.size < count) {
    mines.add(Math.floor(Math.random() * 16));
  }
  const game = {
    id,
    ownerId,
    mineCount: count,
    mines,
    revealed: new Set(),
    status: 'playing', // 'playing' | 'won' | 'lost'
    expiresAt: now + GAME_TTL_MS,
  };
  minesweeperGames.set(id, game);
  return game;
}

function getMinesweeper(id) {
  const g = minesweeperGames.get(id);
  if (!g) return null;
  if (g.expiresAt <= Date.now()) {
    minesweeperGames.delete(id);
    return null;
  }
  return g;
}

function countAdjacentMines(mines, idx) {
  const r = Math.floor(idx / 4);
  const c = idx % 4;
  let total = 0;
  for (let dr = -1; dr <= 1; dr += 1) {
    for (let dc = -1; dc <= 1; dc += 1) {
      if (dr === 0 && dc === 0) continue;
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < 4 && nc >= 0 && nc < 4 && mines.has(nr * 4 + nc)) {
        total += 1;
      }
    }
  }
  return total;
}

function revealMinesweeper(gameId, userId, idx) {
  const game = getMinesweeper(gameId);
  if (!game) return { error: 'This Minesweeper game has expired.' };
  if (game.ownerId !== userId) return { error: 'Start your own game with `/game minesweeper`.' };
  if (game.status !== 'playing') return { error: 'This game has already ended.' };
  if (idx < 0 || idx > 15 || game.revealed.has(idx)) return { game };

  if (game.mines.has(idx)) {
    game.status = 'lost';
    game.revealed.add(idx);
    return { game };
  }

  const stack = [idx];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (game.revealed.has(cur) || game.mines.has(cur)) continue;
    game.revealed.add(cur);
    if (countAdjacentMines(game.mines, cur) === 0) {
      const r = Math.floor(cur / 4);
      const c = cur % 4;
      for (let dr = -1; dr <= 1; dr += 1) {
        for (let dc = -1; dc <= 1; dc += 1) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr >= 0 && nr < 4 && nc >= 0 && nc < 4) {
            const ni = nr * 4 + nc;
            if (!game.revealed.has(ni)) stack.push(ni);
          }
        }
      }
    }
  }

  if (game.revealed.size >= 16 - game.mineCount) {
    game.status = 'won';
  }
  game.expiresAt = Date.now() + GAME_TTL_MS;
  return { game };
}

function buildMinesweeperPayload(game) {
  const over = game.status !== 'playing';
  const rows = [];
  for (let r = 0; r < 4; r += 1) {
    const row = new ActionRowBuilder();
    for (let c = 0; c < 4; c += 1) {
      const idx = r * 4 + c;
      const btn = new ButtonBuilder().setCustomId(`ms_cell:${game.id}:${idx}`);
      if (game.revealed.has(idx)) {
        if (game.mines.has(idx)) {
          btn.setLabel('X').setStyle(ButtonStyle.Danger).setDisabled(true);
        } else {
          const n = countAdjacentMines(game.mines, idx);
          btn.setLabel(n === 0 ? '·' : String(n)).setStyle(ButtonStyle.Success).setDisabled(true);
        }
      } else if (over && game.mines.has(idx)) {
        btn.setLabel('X').setStyle(ButtonStyle.Danger).setDisabled(true);
      } else {
        btn.setLabel('?').setStyle(ButtonStyle.Secondary).setDisabled(over);
      }
      row.addComponents(btn);
    }
    rows.push(row);
  }

  const header =
    game.status === 'won'
      ? '## Minesweeper — You Win'
      : game.status === 'lost'
        ? '## Minesweeper — Boom'
        : '## Minesweeper (4×4)';
  const color =
    game.status === 'won' ? COLORS.SUCCESS : game.status === 'lost' ? COLORS.DANGER : COLORS.BRAND;
  const safeLeft = Math.max(0, 16 - game.mineCount - game.revealed.size);
  const container = buildContainer({
    color,
    header,
    sections: [`**Mines** \`${game.mineCount}\` · **Safe left** \`${over ? 0 : safeLeft}\``],
  });
  return {
    ...v2Payload({ container, actionRows: rows }),
    allowedMentions: { parse: [] },
  };
}

const tictactoeGames = new Map();
const hangmanGames = new Map();
const triviaGames = new Map();
const numberGuessGames = new Map();
const wyrGames = new Map();

const TTT_LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];

const HANGMAN_WORDS = [
  'DISCORD', 'SERVER', 'GAMING', 'KEYBOARD', 'MONITOR', 'HEADSET', 'GALAXY', 'PYTHON',
  'ROCKET', 'COFFEE', 'NOODLE', 'SUNSET', 'WINTER', 'DRAGON', 'KNIGHT', 'SHADOW',
  'CRYSTAL', 'PLANET', 'WIZARD', 'STREAM', 'MODULE', 'SYSTEM', 'CLIENT', 'BOTTLE',
  'PILLOW', 'CAMERA', 'WINDOW', 'GARDEN', 'FOREST', 'BRIDGE', 'CASTLE', 'ISLAND',
  'DESERT', 'OCEAN', 'THUNDER', 'BREEZE', 'MELODY', 'GUITAR', 'PIANO', 'CHORUS',
  'ANIME', 'MANGA', 'BOSSFIGHT', 'SANDBOX', 'PORTAL', 'SHIELD', 'SWORD', 'POTION',
];

const HANGMAN_STAGES = [
  '```\n  +---+\n  |   |\n      |\n      |\n      |\n      |\n=========\n```',
  '```\n  +---+\n  |   |\n  O   |\n      |\n      |\n      |\n=========\n```',
  '```\n  +---+\n  |   |\n  O   |\n  |   |\n      |\n      |\n=========\n```',
  '```\n  +---+\n  |   |\n  O   |\n /|   |\n      |\n      |\n=========\n```',
  '```\n  +---+\n  |   |\n  O   |\n /|\\  |\n      |\n      |\n=========\n```',
  '```\n  +---+\n  |   |\n  O   |\n /|\\  |\n /    |\n      |\n=========\n```',
  '```\n  +---+\n  |   |\n  O   |\n /|\\  |\n / \\  |\n      |\n=========\n```',
];

const TRIVIA_BANK = [
  { cat: 'Tech', q: 'What does HTTP stand for?', opts: ['HyperText Transfer Protocol', 'High Tech Transfer Process', 'Host Terminal Text Protocol', 'Hyperlink Transport Program'], ans: 0 },
  { cat: 'Tech', q: 'Which language runs natively in every modern web browser?', opts: ['Python', 'JavaScript', 'Go', 'Rust'], ans: 1 },
  { cat: 'Tech', q: 'What is the default HTTPS port?', opts: ['80', '22', '443', '8080'], ans: 2 },
  { cat: 'Tech', q: 'Which database is primarily relational (SQL)?', opts: ['Redis', 'MongoDB', 'PostgreSQL', 'Elasticsearch'], ans: 2 },
  { cat: 'Tech', q: 'Which Git command downloads remote commits without merging?', opts: ['git pull', 'git fetch', 'git push', 'git clone'], ans: 1 },
  { cat: 'Gaming', q: 'In Minecraft, which tool mines obsidian?', opts: ['Iron Pickaxe', 'Gold Pickaxe', 'Diamond Pickaxe', 'Stone Pickaxe'], ans: 2 },
  { cat: 'Gaming', q: 'Which game introduced the character Geralt of Rivia?', opts: ['Skyrim', 'The Witcher', 'Dark Souls', 'Dragon Age'], ans: 1 },
  { cat: 'Gaming', q: 'In Valorant, how many rounds must a team win normally to win a match?', opts: ['11', '12', '13', '16'], ans: 2 },
  { cat: 'Gaming', q: 'Which company developed Elden Ring?', opts: ['Capcom', 'FromSoftware', 'Ubisoft', 'Square Enix'], ans: 1 },
  { cat: 'Gaming', q: 'What is the name of the main continent in Genshin Impact?', opts: ['Teyvat', 'Runeterra', 'Hyrule', 'Aether'], ans: 0 },
  { cat: 'Indonesia', q: 'Which island is the most populous in Indonesia?', opts: ['Sumatra', 'Kalimantan', 'Java', 'Sulawesi'], ans: 2 },
  { cat: 'Indonesia', q: 'What is the Indonesian Independence Day date?', opts: ['17 July', '17 August', '28 October', '10 November'], ans: 1 },
  { cat: 'Indonesia', q: 'Which volcano is famous in East Java for its sunrise view?', opts: ['Merapi', 'Rinjani', 'Bromo', 'Krakatau'], ans: 2 },
  { cat: 'Indonesia', q: 'What is the national motto of Indonesia?', opts: ['E Pluribus Unum', 'Bhinneka Tunggal Ika', 'Satyameva Jayate', 'Majulah Singapura'], ans: 1 },
  { cat: 'Anime', q: 'Who is the main protagonist of Attack on Titan?', opts: ['Levi Ackerman', 'Eren Yeager', 'Armin Arlert', 'Reiner Braun'], ans: 1 },
  { cat: 'Anime', q: 'In One Piece, what is the name of Luffy\'s crew?', opts: ['Heart Pirates', 'Red Hair Pirates', 'Straw Hat Pirates', 'Whitebeard Pirates'], ans: 2 },
  { cat: 'Anime', q: 'Which anime features the song "Sparkle" by RADWIMPS?', opts: ['Weathering With You', 'Your Name', 'Suzume', 'A Silent Voice'], ans: 1 },
  { cat: 'Anime', q: 'In Demon Slayer, what breathing style does Tanjiro initially use?', opts: ['Flame Breathing', 'Thunder Breathing', 'Water Breathing', 'Wind Breathing'], ans: 2 },
  { cat: 'Science', q: 'Which planet is known as the Red Planet?', opts: ['Venus', 'Mars', 'Jupiter', 'Mercury'], ans: 1 },
  { cat: 'Science', q: 'What is the chemical symbol for Gold?', opts: ['Ag', 'Gd', 'Au', 'Fe'], ans: 2 },
  { cat: 'Science', q: 'How many bones are in the adult human body?', opts: ['186', '206', '216', '256'], ans: 1 },
  { cat: 'Science', q: 'What gas makes up the majority of Earth\'s atmosphere?', opts: ['Oxygen', 'Carbon Dioxide', 'Nitrogen', 'Argon'], ans: 2 },
  { cat: 'General', q: 'Which ocean is the largest on Earth?', opts: ['Atlantic', 'Indian', 'Arctic', 'Pacific'], ans: 3 },
  { cat: 'General', q: 'How many continents are there on Earth?', opts: ['5', '6', '7', '8'], ans: 2 },
  { cat: 'Music', q: 'How many standard strings does a regular acoustic guitar have?', opts: ['4', '5', '6', '7'], ans: 2 },
  { cat: 'Music', q: 'Which band released the song "About You" (2022)?', opts: ['The 1975', 'Arctic Monkeys', 'Coldplay', 'LANY'], ans: 0 },
];

const WYR_BANK = [
  ['Have unlimited free coffee forever', 'Have unlimited free food delivery forever'],
  ['Never have lag in any game', 'Never wait in traffic again'],
  ['Live in a cozy mountain cabin', 'Live in a modern city penthouse'],
  ['Only listen to one song for a year', 'No music at all for 6 months'],
  ['Speak every language fluently', 'Play every musical instrument fluently'],
  ['Always have 100% phone battery', 'Always have blazing fast Wi-Fi'],
  ['Time travel to the past', 'Time travel to the future'],
  ['Be able to fly', 'Be able to teleport'],
  ['Sleep 4 hours and feel fully rested', 'Never need to eat to stay healthy'],
  ['Give up gaming for a year', 'Give up music for a year'],
  ['Only watch anime/movies subbed', 'Only watch anime/movies dubbed'],
  ['Work 4 days a week for 10 hours', 'Work 5 days a week for 6 hours'],
  ['Have a pause button for life', 'Have a rewind button for 10 seconds'],
  ['Always be 10 minutes early', 'Always know the exact weather'],
  ['Explore the deep ocean', 'Explore outer space'],
  ['Only use light mode forever', 'Never use headphones again'],
  ['Have a personal chef', 'Have a personal driver'],
  ['Restart life at age 10 with current memories', 'Receive a huge cash grant right now'],
  ['Infinite books/manga access', 'Infinite concert tickets'],
  ['Only eat sweet food for a month', 'Only eat spicy food for a month'],
];

// --- Tic-Tac-Toe (3x3 PvP or vs Bot) ---
function checkTttWinner(board) {
  for (const line of TTT_LINES) {
    const [a, b, c] = line;
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return { winner: board[a], line };
    }
  }
  if (board.every((cell) => cell !== 0)) return { winner: 0, line: [] };
  return { winner: null, line: [] };
}

function pickBotTttMove(board) {
  for (const mark of [2, 1]) {
    for (const [a, b, c] of TTT_LINES) {
      const vals = [board[a], board[b], board[c]];
      if (vals.filter((v) => v === mark).length === 2 && vals.includes(0)) {
        return [a, b, c][vals.indexOf(0)];
      }
    }
  }
  if (board[4] === 0) return 4;
  const corners = [0, 2, 6, 8].filter((i) => board[i] === 0);
  if (corners.length > 0) return corners[Math.floor(Math.random() * corners.length)];
  const open = board.map((v, i) => (v === 0 ? i : -1)).filter((i) => i >= 0);
  return open.length > 0 ? open[Math.floor(Math.random() * open.length)] : -1;
}

function createTicTacToe(p1Id, p2Id = null) {
  const now = Date.now();
  pruneGames(tictactoeGames, now);
  const id = crypto.randomBytes(4).toString('hex');
  const game = {
    id,
    p1Id,
    p2Id: p2Id || 'BOT',
    vsBot: !p2Id,
    turn: 1,
    board: Array(9).fill(0),
    winner: null,
    winLine: [],
    expiresAt: now + GAME_TTL_MS,
  };
  tictactoeGames.set(id, game);
  return game;
}

function playTicTacToe(gameId, userId, idx) {
  const game = tictactoeGames.get(gameId);
  if (!game || game.expiresAt <= Date.now()) {
    tictactoeGames.delete(gameId);
    return { error: 'This Tic-Tac-Toe game has expired.' };
  }
  if (game.winner !== null) return { error: 'This game has already ended.' };
  const expected = game.turn === 1 ? game.p1Id : game.p2Id;
  if (userId !== expected) return { error: 'It is not your turn.' };
  if (idx < 0 || idx > 8 || game.board[idx] !== 0) return { error: 'Cell is already taken.' };

  game.board[idx] = game.turn;
  let res = checkTttWinner(game.board);
  game.winner = res.winner;
  game.winLine = res.line;

  if (game.winner === null) {
    game.turn = game.turn === 1 ? 2 : 1;
    if (game.vsBot && game.turn === 2) {
      const botIdx = pickBotTttMove(game.board);
      if (botIdx >= 0) {
        game.board[botIdx] = 2;
        res = checkTttWinner(game.board);
        game.winner = res.winner;
        game.winLine = res.line;
      }
      if (game.winner === null) game.turn = 1;
    }
  }
  game.expiresAt = Date.now() + GAME_TTL_MS;
  return { game };
}

function buildTicTacToePayload(game) {
  const finished = game.winner !== null;
  const p2Label = game.vsBot ? 'Bot' : `<@${game.p2Id}>`;
  let status = `Turn: ${game.turn === 1 ? `X · <@${game.p1Id}>` : `O · ${p2Label}`}`;
  let color = COLORS.BRAND;
  if (game.winner === 0) {
    status = 'Result: **Draw**';
    color = COLORS.NEUTRAL;
  } else if (game.winner === 1) {
    status = `Winner: **X** (<@${game.p1Id}>)`;
    color = COLORS.SUCCESS;
  } else if (game.winner === 2) {
    status = `Winner: **O** (${p2Label})`;
    color = game.vsBot ? COLORS.DANGER : COLORS.SUCCESS;
  }

  const rows = [];
  for (let r = 0; r < 3; r += 1) {
    const row = new ActionRowBuilder();
    for (let c = 0; c < 3; c += 1) {
      const i = r * 3 + c;
      const v = game.board[i];
      const isWinCell = game.winLine.includes(i);
      const label = v === 1 ? 'X' : v === 2 ? 'O' : '·';
      const style = isWinCell
        ? ButtonStyle.Success
        : v === 1
          ? ButtonStyle.Primary
          : v === 2
            ? ButtonStyle.Danger
            : ButtonStyle.Secondary;
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(`ttt_cell:${game.id}:${i}`)
          .setLabel(label)
          .setStyle(style)
          .setDisabled(finished || v !== 0)
      );
    }
    rows.push(row);
  }

  const container = buildContainer({
    color,
    header: `## Tic-Tac-Toe${game.vsBot ? ' (vs Bot)' : ''}`,
    sections: [status],
  });
  return { ...v2Payload({ container, actionRows: rows }), allowedMentions: { parse: [] } };
}

// --- Hangman ---
function createHangman(ownerId) {
  const now = Date.now();
  pruneGames(hangmanGames, now);
  const id = crypto.randomBytes(4).toString('hex');
  const word = HANGMAN_WORDS[Math.floor(Math.random() * HANGMAN_WORDS.length)];
  const game = {
    id,
    ownerId,
    word,
    guessed: new Set(),
    mistakes: 0,
    maxMistakes: 6,
    status: 'playing', // 'playing' | 'won' | 'lost'
    expiresAt: now + GAME_TTL_MS,
  };
  hangmanGames.set(id, game);
  return game;
}

function getHangman(id) {
  const g = hangmanGames.get(id);
  if (!g || g.expiresAt <= Date.now()) {
    hangmanGames.delete(id);
    return null;
  }
  return g;
}

function guessHangmanLetter(gameId, userId, rawLetter) {
  const game = getHangman(gameId);
  if (!game) return { error: 'This Hangman game has expired.' };
  if (game.ownerId !== userId) return { error: 'Start your own game with `/game hangman`.' };
  if (game.status !== 'playing') return { error: 'This game has already ended.' };

  const letter = String(rawLetter || '').trim().toUpperCase().slice(0, 1);
  if (!/^[A-Z]$/.test(letter)) return { error: 'Enter a single letter (A-Z).' };
  if (game.guessed.has(letter)) return { error: `You already guessed \`${letter}\`.` };

  game.guessed.add(letter);
  if (!game.word.includes(letter)) {
    game.mistakes += 1;
    if (game.mistakes >= game.maxMistakes) game.status = 'lost';
  } else {
    const solved = [...game.word].every((ch) => game.guessed.has(ch));
    if (solved) game.status = 'won';
  }
  game.expiresAt = Date.now() + GAME_TTL_MS;
  return { game };
}

function giveUpHangman(gameId, userId) {
  const game = getHangman(gameId);
  if (!game) return { error: 'This Hangman game has expired.' };
  if (game.ownerId !== userId) return { error: 'Start your own game with `/game hangman`.' };
  game.status = 'lost';
  game.mistakes = game.maxMistakes;
  return { game };
}

function buildHangmanPayload(game) {
  const over = game.status !== 'playing';
  const masked = [...game.word]
    .map((ch) => (over || game.guessed.has(ch) ? ch : '_'))
    .join(' ');
  const missed = [...game.guessed].filter((ch) => !game.word.includes(ch));
  const stage = HANGMAN_STAGES[Math.min(game.mistakes, HANGMAN_STAGES.length - 1)];

  const header =
    game.status === 'won'
      ? '## Hangman — You Win'
      : game.status === 'lost'
        ? '## Hangman — Game Over'
        : '## Hangman';
  const color =
    game.status === 'won' ? COLORS.SUCCESS : game.status === 'lost' ? COLORS.DANGER : COLORS.BRAND;
  const info =
    `**Word:** \`${masked}\`\n` +
    `**Mistakes:** \`${game.mistakes}/${game.maxMistakes}\`` +
    (missed.length > 0 ? ` · **Missed:** \`${missed.join(' ')}\`` : '') +
    (game.status === 'lost' ? `\nAnswer was **${game.word}**.` : '');

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`hm_guess:${game.id}`)
      .setLabel('Guess Letter')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(over),
    new ButtonBuilder()
      .setCustomId(`hm_giveup:${game.id}`)
      .setLabel('Give Up')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(over)
  );

  const container = buildContainer({
    color,
    header,
    sections: [stage, info],
  });
  return v2Payload({ container, actionRows: [row] });
}

// --- Trivia ---
function createTrivia(ownerId) {
  const now = Date.now();
  pruneGames(triviaGames, now);
  const id = crypto.randomBytes(4).toString('hex');
  const item = TRIVIA_BANK[Math.floor(Math.random() * TRIVIA_BANK.length)];
  const game = {
    id,
    ownerId,
    cat: item.cat,
    q: item.q,
    opts: item.opts,
    ans: item.ans,
    picked: null,
    expiresAt: now + GAME_TTL_MS,
  };
  triviaGames.set(id, game);
  return game;
}

function answerTrivia(gameId, userId, choiceIdx) {
  const game = triviaGames.get(gameId);
  if (!game || game.expiresAt <= Date.now()) {
    triviaGames.delete(gameId);
    return { error: 'This Trivia question has expired.' };
  }
  if (game.picked !== null) return { error: 'This question was already answered.' };
  if (choiceIdx < 0 || choiceIdx > 3) return { error: 'Invalid option.' };
  game.picked = choiceIdx;
  game.answeredBy = userId;
  return { game };
}

function buildTriviaPayload(game) {
  const letters = ['A', 'B', 'C', 'D'];
  const answered = game.picked !== null;
  const correct = answered && game.picked === game.ans;
  const color = !answered ? COLORS.BRAND : correct ? COLORS.SUCCESS : COLORS.DANGER;
  const optionsText = game.opts.map((o, i) => `**${letters[i]}.** ${o}`).join('\n');
  const status = !answered
    ? 'Pick an answer below.'
    : correct
      ? `<@${game.answeredBy}> got it right (**${letters[game.ans]}**)!`
      : `<@${game.answeredBy}> missed. Correct answer: **${letters[game.ans]}. ${game.opts[game.ans]}**`;

  const row = new ActionRowBuilder().addComponents(
    letters.map((lbl, i) => {
      let style = ButtonStyle.Secondary;
      if (answered) {
        if (i === game.ans) style = ButtonStyle.Success;
        else if (i === game.picked) style = ButtonStyle.Danger;
      }
      return new ButtonBuilder()
        .setCustomId(`triv_ans:${game.id}:${i}`)
        .setLabel(lbl)
        .setStyle(style)
        .setDisabled(answered);
    })
  );

  const container = buildContainer({
    color,
    header: `## Trivia · ${game.cat}`,
    sections: [`**${game.q}**\n\n${optionsText}`, status],
  });
  return { ...v2Payload({ container, actionRows: [row] }), allowedMentions: { parse: [] } };
}

// --- Number Guessing (1-100) ---
function createNumberGuess(ownerId) {
  const now = Date.now();
  pruneGames(numberGuessGames, now);
  const id = crypto.randomBytes(4).toString('hex');
  const game = {
    id,
    ownerId,
    secret: Math.floor(Math.random() * 100) + 1,
    min: 1,
    max: 100,
    tries: 0,
    maxTries: 7,
    history: [],
    status: 'playing', // 'playing' | 'won' | 'lost'
    expiresAt: now + GAME_TTL_MS,
  };
  numberGuessGames.set(id, game);
  return game;
}

function getNumberGuess(id) {
  const g = numberGuessGames.get(id);
  if (!g || g.expiresAt <= Date.now()) {
    numberGuessGames.delete(id);
    return null;
  }
  return g;
}

function submitNumberGuess(gameId, userId, rawNumber) {
  const game = getNumberGuess(gameId);
  if (!game) return { error: 'This Number Guessing game has expired.' };
  if (game.ownerId !== userId) return { error: 'Start your own game with `/game guess`.' };
  if (game.status !== 'playing') return { error: 'This game has already ended.' };

  const num = Number.parseInt(String(rawNumber || '').trim(), 10);
  if (!Number.isFinite(num) || num < 1 || num > 100) {
    return { error: 'Enter a valid whole number between `1` and `100`.' };
  }

  game.tries += 1;
  if (num === game.secret) {
    game.status = 'won';
    game.history.push(`${num} (correct)`);
  } else if (num < game.secret) {
    game.min = Math.max(game.min, num + 1);
    game.history.push(`${num} ↑`);
  } else {
    game.max = Math.min(game.max, num - 1);
    game.history.push(`${num} ↓`);
  }

  if (game.status === 'playing' && game.tries >= game.maxTries) {
    game.status = 'lost';
  }
  game.expiresAt = Date.now() + GAME_TTL_MS;
  return { game };
}

function buildNumberGuessPayload(game) {
  const over = game.status !== 'playing';
  const header =
    game.status === 'won'
      ? '## Number Guess — You Found It'
      : game.status === 'lost'
        ? '## Number Guess — Out of Tries'
        : '## Number Guess (1–100)';
  const color =
    game.status === 'won' ? COLORS.SUCCESS : game.status === 'lost' ? COLORS.DANGER : COLORS.BRAND;
  const body =
    game.status === 'won'
      ? `Found **${game.secret}** in \`${game.tries}/${game.maxTries}\` tries.`
      : game.status === 'lost'
        ? `The secret number was **${game.secret}**.`
        : `Range: \`${game.min}\` – \`${game.max}\` · Tries: \`${game.tries}/${game.maxTries}\``;
  const hist = game.history.length > 0 ? `\n**History:** ${game.history.map((h) => `\`${h}\``).join(' ')}` : '';

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`ng_guess:${game.id}`)
      .setLabel('Enter Guess')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(over)
  );

  const container = buildContainer({
    color,
    header,
    sections: [`${body}${hist}`],
  });
  return v2Payload({ container, actionRows: [row] });
}

// --- Would You Rather ---
function createWyr() {
  const now = Date.now();
  pruneGames(wyrGames, now);
  const id = crypto.randomBytes(4).toString('hex');
  const pair = WYR_BANK[Math.floor(Math.random() * WYR_BANK.length)];
  const game = {
    id,
    optA: pair[0],
    optB: pair[1],
    votesA: new Set(),
    votesB: new Set(),
    expiresAt: now + 30 * 60_000,
  };
  wyrGames.set(id, game);
  return game;
}

function voteWyr(gameId, userId, choice) {
  const game = wyrGames.get(gameId);
  if (!game || game.expiresAt <= Date.now()) {
    wyrGames.delete(gameId);
    return { error: 'This Would You Rather poll has expired.' };
  }
  if (choice === 0) {
    game.votesB.delete(userId);
    game.votesA.add(userId);
  } else {
    game.votesA.delete(userId);
    game.votesB.add(userId);
  }
  return { game };
}

function buildWyrPayload(game) {
  const a = game.votesA.size;
  const b = game.votesB.size;
  const total = a + b;
  const pctA = total > 0 ? Math.round((a / total) * 100) : 0;
  const pctB = total > 0 ? Math.round((b / total) * 100) : 0;

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`wyr_vote:${game.id}:0`).setLabel('Option A').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`wyr_vote:${game.id}:1`).setLabel('Option B').setStyle(ButtonStyle.Secondary)
  );

  const container = buildContainer({
    color: COLORS.BRAND,
    header: '## Would You Rather',
    sections: [
      `**A:** ${game.optA}\n\`${a} vote(s) · ${pctA}%\`\n\n**B:** ${game.optB}\n\`${b} vote(s) · ${pctB}%\``,
    ],
    footer: `${total} total vote(s)`,
  });
  return v2Payload({ container, actionRows: [row] });
}

module.exports = {
  createConnect4,
  dropConnect4,
  forfeitConnect4,
  checkConnect4Winner,
  buildConnect4Payload,
  createMinesweeper,
  revealMinesweeper,
  buildMinesweeperPayload,
  createTicTacToe,
  playTicTacToe,
  buildTicTacToePayload,
  createHangman,
  getHangman,
  guessHangmanLetter,
  giveUpHangman,
  buildHangmanPayload,
  createTrivia,
  answerTrivia,
  buildTriviaPayload,
  createNumberGuess,
  getNumberGuess,
  submitNumberGuess,
  buildNumberGuessPayload,
  createWyr,
  voteWyr,
  buildWyrPayload,
};
