'use strict';

const crypto = require('node:crypto');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const {
  TRIVIA_BANK,
  TRUE_FALSE_BANK,
  WORD_BANK,
  WYR_BANK,
  pickNonRepeating,
} = require('./gameBanks');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

const GAME_TTL_MS = 10 * 60_000;
const MAX_GAMES = 200;
const connect4Games = new Map();
const minesweeperGames = new Map();
const tictactoeGames = new Map();
const hangmanGames = new Map();
const scrambleGames = new Map();
const triviaGames = new Map();
const trueFalseGames = new Map();
const numberGuessGames = new Map();
const wyrGames = new Map();

const TTT_LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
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

function formatStreakLine(streakInfo) {
  if (!streakInfo) return '';
  const streak = Number(streakInfo.currentStreak) || 0;
  const best = Number(streakInfo.bestStreak) || 0;
  const wins = Number(streakInfo.wins) || 0;
  const fire = streak >= 3 ? '🔥 ' : '';
  return `${fire}Streak: \`${streak}\` · Best: \`${best}\` · Wins: \`${wins}\``;
}

function scrambleWord(word) {
  const letters = [...String(word || '')];
  if (letters.length <= 1) return letters.join('');
  let shuffled = letters.join('');
  for (let attempt = 0; attempt < 8 && shuffled === word; attempt += 1) {
    const arr = [...letters];
    for (let i = arr.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    shuffled = arr.join('');
  }
  if (shuffled === word) shuffled = letters.reverse().join('');
  return shuffled;
}

// --- Connect 4 (6 rows x 7 cols) ---
function createConnect4(p1Id, p2Id) {
  const now = Date.now();
  pruneGames(connect4Games, now);
  const id = crypto.randomBytes(4).toString('hex');
  const board = Array.from({ length: 6 }, () => Array(7).fill(0));
  const game = { id, p1Id, p2Id, turn: 1, board, winner: null, expiresAt: now + GAME_TTL_MS };
  connect4Games.set(id, game);
  return game;
}

function getConnect4(id) {
  const g = connect4Games.get(id);
  if (!g || g.expiresAt <= Date.now()) {
    connect4Games.delete(id);
    return null;
  }
  return g;
}

function checkConnect4Winner(board) {
  const dirs = [[0, 1], [1, 0], [1, 1], [1, -1]];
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
  return board[0].every((cell) => cell !== 0) ? 0 : null;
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
    if (game.board[r][col] === 0) { placedRow = r; break; }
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

function buildBar(filled, total, width = 10, fillChar = '█', emptyChar = '░') {
  const safeTotal = Math.max(1, Number(total) || 1);
  const clamped = Math.min(safeTotal, Math.max(0, Number(filled) || 0));
  const count = Math.round((clamped / safeTotal) * width);
  return `${fillChar.repeat(count)}${emptyChar.repeat(Math.max(0, width - count))}`;
}

function buildRangeGauge(min, max, width = 12) {
  const lo = Math.min(100, Math.max(1, Math.floor(Number(min) || 1)));
  const hi = Math.min(100, Math.max(lo, Math.floor(Number(max) || 100)));
  const startIdx = Math.min(width - 1, Math.floor(((lo - 1) / 100) * width));
  const endIdx = Math.min(width - 1, Math.max(startIdx, Math.floor(((hi - 1) / 100) * width)));
  let bar = '';
  for (let i = 0; i < width; i += 1) {
    bar += i >= startIdx && i <= endIdx ? '▰' : '▱';
  }
  return `\`1\` ${bar} \`100\``;
}

function buildHearts(remaining, max) {
  const safeMax = Math.max(1, Number(max) || 1);
  const left = Math.min(safeMax, Math.max(0, Number(remaining) || 0));
  return `${'❤️'.repeat(left)}${'🖤'.repeat(safeMax - left)}`;
}

function buildConnect4Payload(game, streakInfo = null) {
  const symbols = { 0: '⚫', 1: '🔴', 2: '🟡' };
  const grid = game.board.map((row) => row.map((v) => symbols[v]).join('')).join('\n');
  const colNums = '1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣7️⃣';
  const moves = game.board.reduce((acc, row) => acc + row.filter((v) => v !== 0).length, 0);
  let statusLine = `🔴 <@${game.p1Id}> vs 🟡 <@${game.p2Id}>\nTurn: ${game.turn === 1 ? `🔴 <@${game.p1Id}>` : `🟡 <@${game.p2Id}>`} · Move \`#${moves + 1}\``;
  let color = COLORS.GOLD;
  let header = '## 🔴🟡 Connect 4 Arena';
  if (game.winner === 0) {
    header = '## 🤝 Connect 4 — Draw!';
    statusLine = `🔴 <@${game.p1Id}> vs 🟡 <@${game.p2Id}>\nBoard full after \`${moves}\` moves.`;
    color = COLORS.SLATE;
  } else if (game.winner === 1) {
    header = '## 🏆 Connect 4 — Victory!';
    statusLine = `Winner: 🔴 <@${game.p1Id}> defeated 🟡 <@${game.p2Id}> in \`${moves}\` moves!`;
    color = COLORS.SUCCESS;
  } else if (game.winner === 2) {
    header = '## 🏆 Connect 4 — Victory!';
    statusLine = `Winner: 🟡 <@${game.p2Id}> defeated 🔴 <@${game.p1Id}> in \`${moves}\` moves!`;
    color = COLORS.SUCCESS;
  }
  const streakLine = formatStreakLine(streakInfo);
  if (streakLine) statusLine += `\n${streakLine}`;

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
    header,
    sections: [statusLine, `${grid}\n${colNums}`],
    footer: finished ? 'GG! Run /game connect4 for a rematch' : 'First to connect 4 in a row wins',
  });
  return { ...v2Payload({ container, actionRows: [row1, row2] }), allowedMentions: { parse: [] } };
}

// --- Minesweeper (4x4 button grid) ---
function createMinesweeper(ownerId, mineCount = 4) {
  const now = Date.now();
  pruneGames(minesweeperGames, now);
  const id = crypto.randomBytes(4).toString('hex');
  const count = Math.min(7, Math.max(3, Math.floor(Number(mineCount) || 4)));
  const mines = new Set();
  while (mines.size < count) mines.add(Math.floor(Math.random() * 16));
  const game = { id, ownerId, mineCount: count, mines, revealed: new Set(), status: 'playing', expiresAt: now + GAME_TTL_MS };
  minesweeperGames.set(id, game);
  return game;
}

function getMinesweeper(id) {
  const g = minesweeperGames.get(id);
  if (!g || g.expiresAt <= Date.now()) {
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
      if (nr >= 0 && nr < 4 && nc >= 0 && nc < 4 && mines.has(nr * 4 + nc)) total += 1;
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

  if (game.revealed.size >= 16 - game.mineCount) game.status = 'won';
  game.expiresAt = Date.now() + GAME_TTL_MS;
  return { game };
}

function buildMinesweeperPayload(game, streakInfo = null) {
  const over = game.status !== 'playing';
  const rows = [];
  for (let r = 0; r < 4; r += 1) {
    const row = new ActionRowBuilder();
    for (let c = 0; c < 4; c += 1) {
      const idx = r * 4 + c;
      const btn = new ButtonBuilder().setCustomId(`ms_cell:${game.id}:${idx}`);
      if (game.revealed.has(idx)) {
        if (game.mines.has(idx)) btn.setLabel('💣').setStyle(ButtonStyle.Danger).setDisabled(true);
        else {
          const n = countAdjacentMines(game.mines, idx);
          btn.setLabel(n === 0 ? '·' : String(n)).setStyle(ButtonStyle.Success).setDisabled(true);
        }
      } else if (over && game.mines.has(idx)) {
        btn.setLabel('💣').setStyle(ButtonStyle.Danger).setDisabled(true);
      } else {
        btn.setLabel('?').setStyle(ButtonStyle.Secondary).setDisabled(over);
      }
      row.addComponents(btn);
    }
    rows.push(row);
  }
  if (over) {
    rows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`game_next:ms:${game.mineCount}`)
          .setLabel('Play Again')
          .setStyle(ButtonStyle.Primary)
      )
    );
  }

  const header =
    game.status === 'won'
      ? '## 🏆 Minesweeper — Cleared!'
      : game.status === 'lost'
        ? '## 💥 Minesweeper — Boom!'
        : '## 💣 Minesweeper · 4×4';
  const color = game.status === 'won' ? COLORS.SUCCESS : game.status === 'lost' ? COLORS.DANGER : COLORS.SLATE;
  const totalSafe = 16 - game.mineCount;
  const clearedSafe = game.status === 'lost'
    ? Math.max(0, game.revealed.size - 1)
    : Math.min(totalSafe, game.revealed.size);
  const safeLeft = Math.max(0, totalSafe - clearedSafe);
  const streakLine = over ? formatStreakLine(streakInfo) : '';
  const body =
    `\`${buildBar(clearedSafe, totalSafe, 10, '🟩', '⬛')}\` **${clearedSafe}/${totalSafe}** safe\n` +
    `**Mines** \`${game.mineCount}\` · **Safe left** \`${over ? 0 : safeLeft}\`` +
    (streakLine ? `\n${streakLine}` : '');

  const container = buildContainer({
    color,
    header,
    sections: [body],
    footer: over ? 'Tap Play Again for a fresh minefield' : 'Numbers show how many mines touch that tile',
  });
  return { ...v2Payload({ container, actionRows: rows }), allowedMentions: { parse: [] } };
}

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
  const game = { id, p1Id, p2Id: p2Id || 'BOT', vsBot: !p2Id, turn: 1, board: Array(9).fill(0), winner: null, winLine: [], expiresAt: now + GAME_TTL_MS };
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

function buildTicTacToePayload(game, streakInfo = null) {
  const finished = game.winner !== null;
  const p2Label = game.vsBot ? '🤖 Bot' : `<@${game.p2Id}>`;
  let header = `## ❌⭕ Tic-Tac-Toe${game.vsBot ? ' · Solo' : ' · Duel'}`;
  let status = `❌ <@${game.p1Id}> vs ⭕ ${p2Label}\nTurn: ${game.turn === 1 ? `❌ <@${game.p1Id}>` : `⭕ ${p2Label}`}`;
  let color = COLORS.BRAND;
  if (game.winner === 0) {
    header = '## 🤝 Tic-Tac-Toe — Draw!';
    status = `❌ <@${game.p1Id}> vs ⭕ ${p2Label}\nEvenly matched — no winner this round.`;
    color = COLORS.SLATE;
  } else if (game.winner === 1) {
    header = '## 🏆 Tic-Tac-Toe — X Wins!';
    status = `❌ <@${game.p1Id}> claimed victory over ⭕ ${p2Label}!`;
    color = COLORS.SUCCESS;
  } else if (game.winner === 2) {
    header = game.vsBot ? '## 💥 Tic-Tac-Toe — Bot Wins!' : '## 🏆 Tic-Tac-Toe — O Wins!';
    status = `⭕ ${p2Label} claimed victory over ❌ <@${game.p1Id}>!`;
    color = game.vsBot ? COLORS.DANGER : COLORS.SUCCESS;
  }
  const streakLine = finished ? formatStreakLine(streakInfo) : '';
  if (streakLine) status += `\n${streakLine}`;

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
  if (finished && game.vsBot) {
    rows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('game_next:ttt:bot')
          .setLabel('Play Again')
          .setStyle(ButtonStyle.Primary)
      )
    );
  }

  const container = buildContainer({
    color,
    header,
    sections: [status],
    footer: finished ? 'GG! Run /game tictactoe for a rematch' : 'Get 3 in a row to win',
  });
  return { ...v2Payload({ container, actionRows: rows }), allowedMentions: { parse: [] } };
}

// --- Hangman (120+ words with category hints) ---
function createHangman(ownerId, historyKey = 'hangman') {
  const now = Date.now();
  pruneGames(hangmanGames, now);
  const id = crypto.randomBytes(4).toString('hex');
  const entry = pickNonRepeating(WORD_BANK, `hm:${historyKey}`);
  const game = {
    id,
    ownerId,
    word: entry.word,
    hint: entry.hint,
    guessed: new Set(),
    mistakes: 0,
    maxMistakes: 6,
    status: 'playing',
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
  } else if ([...game.word].every((ch) => game.guessed.has(ch))) {
    game.status = 'won';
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

function buildHangmanPayload(game, streakInfo = null) {
  const over = game.status !== 'playing';
  const masked = [...game.word].map((ch) => (over || game.guessed.has(ch) ? `\`${ch}\`` : '`·`')).join(' ');
  const missed = [...game.guessed].filter((ch) => !game.word.includes(ch));
  const stage = HANGMAN_STAGES[Math.min(game.mistakes, HANGMAN_STAGES.length - 1)];
  const livesLeft = Math.max(0, game.maxMistakes - game.mistakes);
  const streakLine = over ? formatStreakLine(streakInfo) : '';

  const header =
    game.status === 'won'
      ? '## 🎉 Hangman — Saved!'
      : game.status === 'lost'
        ? '## 💀 Hangman — Game Over'
        : '## 🪢 Hangman';
  const color = game.status === 'won' ? COLORS.SUCCESS : game.status === 'lost' ? COLORS.DANGER : COLORS.ORANGE;
  const info =
    `🏷️ **Category:** \`${game.hint}\` · **Lives:** ${buildHearts(livesLeft, game.maxMistakes)}\n` +
    `${masked}  (\`${game.word.length}\` letters)` +
    (missed.length > 0 ? `\n**Missed:** ${missed.map((l) => `\`${l}\``).join(' ')}` : '') +
    (game.status === 'lost' ? `\nAnswer was **${game.word}**.` : '') +
    (streakLine ? `\n${streakLine}` : '');

  const buttons = [
    new ButtonBuilder()
      .setCustomId(`hm_guess:${game.id}`)
      .setLabel('Guess Letter')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(over),
    new ButtonBuilder()
      .setCustomId(`hm_giveup:${game.id}`)
      .setLabel('Give Up')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(over),
  ];
  if (over) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId('game_next:hangman:all')
        .setLabel('Play Again')
        .setStyle(ButtonStyle.Success)
    );
  }

  const container = buildContainer({
    color,
    header,
    sections: [stage, info],
    footer: over ? 'Tap Play Again for a new word' : 'Tap Guess Letter to enter A–Z',
  });
  return v2Payload({ container, actionRows: [new ActionRowBuilder().addComponents(buttons)] });
}

// --- Word Scramble (120+ words with category hints) ---
function createScramble(ownerId, historyKey = 'scramble') {
  const now = Date.now();
  pruneGames(scrambleGames, now);
  const id = crypto.randomBytes(4).toString('hex');
  const entry = pickNonRepeating(WORD_BANK, `scr:${historyKey}`);
  const game = {
    id,
    ownerId,
    word: entry.word,
    hint: entry.hint,
    scrambled: scrambleWord(entry.word),
    tries: 0,
    maxTries: 3,
    status: 'playing',
    lastGuess: '',
    expiresAt: now + GAME_TTL_MS,
  };
  scrambleGames.set(id, game);
  return game;
}

function getScramble(id) {
  const g = scrambleGames.get(id);
  if (!g || g.expiresAt <= Date.now()) {
    scrambleGames.delete(id);
    return null;
  }
  return g;
}

function guessScrambleWord(gameId, userId, rawGuess) {
  const game = getScramble(gameId);
  if (!game) return { error: 'This Word Scramble game has expired.' };
  if (game.ownerId !== userId) return { error: 'Start your own game with `/game scramble`.' };
  if (game.status !== 'playing') return { error: 'This game has already ended.' };

  const guess = String(rawGuess || '').trim().toUpperCase().replace(/[^A-Z]/g, '');
  if (!guess) return { error: 'Enter a valid word (letters A-Z).' };

  game.tries += 1;
  game.lastGuess = guess;
  if (guess === game.word) {
    game.status = 'won';
  } else if (game.tries >= game.maxTries) {
    game.status = 'lost';
  }
  game.expiresAt = Date.now() + GAME_TTL_MS;
  return { game };
}

function giveUpScramble(gameId, userId) {
  const game = getScramble(gameId);
  if (!game) return { error: 'This Word Scramble game has expired.' };
  if (game.ownerId !== userId) return { error: 'Start your own game with `/game scramble`.' };
  game.status = 'lost';
  return { game };
}

function buildScramblePayload(game, streakInfo = null) {
  const over = game.status !== 'playing';
  const streakLine = over ? formatStreakLine(streakInfo) : '';
  const header =
    game.status === 'won'
      ? '## 🎉 Word Scramble — Cracked!'
      : game.status === 'lost'
        ? '## 💥 Word Scramble — Game Over'
        : '## 🔤 Word Scramble';
  const color = game.status === 'won' ? COLORS.SUCCESS : game.status === 'lost' ? COLORS.DANGER : COLORS.ORANGE;
  const tiles = [...game.scrambled].map((ch) => `\`${ch}\``).join(' ');
  const triesDots = `${'●'.repeat(Math.max(0, game.maxTries - game.tries))}${'○'.repeat(Math.min(game.maxTries, game.tries))}`;
  const body =
    `🏷️ **Category:** \`${game.hint}\` · **Tries:** \`${triesDots}\` (${game.maxTries - game.tries} left)\n` +
    `### ${tiles}\n` +
    `\`${game.word.length}\` letters` +
    (game.lastGuess && !over ? ` · Last guess: \`${game.lastGuess}\`` : '') +
    (over ? `\nAnswer: **${game.word}**` : '') +
    (streakLine ? `\n${streakLine}` : '');

  const buttons = [
    new ButtonBuilder()
      .setCustomId(`scr_guess:${game.id}`)
      .setLabel('Guess Word')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(over),
    new ButtonBuilder()
      .setCustomId(`scr_giveup:${game.id}`)
      .setLabel('Give Up')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(over),
  ];
  if (over) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId('game_next:scramble:all')
        .setLabel('Play Again')
        .setStyle(ButtonStyle.Success)
    );
  }

  const container = buildContainer({
    color,
    header,
    sections: [body],
    footer: over ? 'Tap Play Again for another scramble' : 'Unscramble all letters in the right order',
  });
  return v2Payload({ container, actionRows: [new ActionRowBuilder().addComponents(buttons)] });
}

// --- Trivia (112+ questions, 7 categories, anti-repeat) ---
function createTrivia(ownerId, category = 'all', historyKey = 'trivia') {
  const now = Date.now();
  pruneGames(triviaGames, now);
  const id = crypto.randomBytes(4).toString('hex');
  const filterCat = category && category.toLowerCase() !== 'all' ? category.toLowerCase() : null;
  const item = pickNonRepeating(
    TRIVIA_BANK,
    `triv:${historyKey}:${filterCat || 'all'}`,
    filterCat ? (q) => q.cat.toLowerCase() === filterCat : null
  );
  const game = {
    id,
    ownerId,
    categoryFilter: filterCat || 'all',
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

function buildTriviaPayload(game, streakInfo = null) {
  const letters = ['A', 'B', 'C', 'D'];
  const answered = game.picked !== null;
  const correct = answered && game.picked === game.ans;
  const color = !answered ? COLORS.PURPLE : correct ? COLORS.SUCCESS : COLORS.DANGER;
  const optionsText = game.opts.map((o, i) => {
    let badge = `\`${letters[i]}\``;
    if (answered) {
      if (i === game.ans) badge = `✅ \`${letters[i]}\``;
      else if (i === game.picked) badge = `❌ \`${letters[i]}\``;
    }
    return `${badge}  ${o}`;
  }).join('\n');
  const streakLine = answered ? formatStreakLine(streakInfo) : '';
  const status = !answered
    ? 'First click locks the answer — choose wisely!'
    : (correct
        ? `🎉 <@${game.answeredBy}> nailed it (**${letters[game.ans]}**)!`
        : `💥 <@${game.answeredBy}> missed. Correct: **${letters[game.ans]}. ${game.opts[game.ans]}**`) +
      (streakLine ? `\n${streakLine}` : '');

  const rows = [
    new ActionRowBuilder().addComponents(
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
    ),
  ];
  if (answered) {
    rows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`game_next:trivia:${game.categoryFilter || 'all'}`)
          .setLabel('Next Question')
          .setStyle(ButtonStyle.Primary)
      )
    );
  }

  const container = buildContainer({
    color,
    header: `## 🧠 Trivia · ${game.cat}`,
    sections: [`> **${game.q}**\n\n${optionsText}`, status],
    footer: answered ? 'Keep your streak going!' : 'Quiz Arena · Earn wins & streaks',
  });
  return { ...v2Payload({ container, actionRows: rows }), allowedMentions: { parse: [] } };
}

// --- True or False (50+ facts & myths) ---
function createTrueFalse(ownerId, historyKey = 'tf') {
  const now = Date.now();
  pruneGames(trueFalseGames, now);
  const id = crypto.randomBytes(4).toString('hex');
  const item = pickNonRepeating(TRUE_FALSE_BANK, `tf:${historyKey}`);
  const game = {
    id,
    ownerId,
    cat: item.cat,
    statement: item.statement,
    answer: Boolean(item.answer),
    fact: item.fact,
    picked: null,
    expiresAt: now + GAME_TTL_MS,
  };
  trueFalseGames.set(id, game);
  return game;
}

function answerTrueFalse(gameId, userId, choiceBool) {
  const game = trueFalseGames.get(gameId);
  if (!game || game.expiresAt <= Date.now()) {
    trueFalseGames.delete(gameId);
    return { error: 'This True/False question has expired.' };
  }
  if (game.picked !== null) return { error: 'This question was already answered.' };
  game.picked = Boolean(choiceBool);
  game.answeredBy = userId;
  return { game };
}

function buildTrueFalsePayload(game, streakInfo = null) {
  const answered = game.picked !== null;
  const correct = answered && game.picked === game.answer;
  const color = !answered ? COLORS.CYAN : correct ? COLORS.SUCCESS : COLORS.DANGER;
  const streakLine = answered ? formatStreakLine(streakInfo) : '';
  const status = !answered
    ? 'Is this statement **Fact (True)** or **Myth (False)**?'
    : (correct
        ? `🎉 <@${game.answeredBy}> got it right (**${game.answer ? 'True' : 'False'}**)!`
        : `💥 <@${game.answeredBy}> missed. Answer: **${game.answer ? 'True' : 'False'}**.`) +
      `\n💡 *${game.fact}*` +
      (streakLine ? `\n${streakLine}` : '');

  const buttons = [
    new ButtonBuilder()
      .setCustomId(`tf_ans:${game.id}:1`)
      .setLabel('True')
      .setStyle(answered ? (game.answer ? ButtonStyle.Success : game.picked ? ButtonStyle.Danger : ButtonStyle.Secondary) : ButtonStyle.Success)
      .setDisabled(answered),
    new ButtonBuilder()
      .setCustomId(`tf_ans:${game.id}:0`)
      .setLabel('False')
      .setStyle(answered ? (!game.answer ? ButtonStyle.Success : !game.picked ? ButtonStyle.Danger : ButtonStyle.Secondary) : ButtonStyle.Danger)
      .setDisabled(answered),
  ];
  if (answered) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId('game_next:tf:all')
        .setLabel('Next Question')
        .setStyle(ButtonStyle.Primary)
    );
  }

  const container = buildContainer({
    color,
    header: `## ⚡ Fact or Myth · ${game.cat}`,
    sections: [`> **${game.statement}**`, status],
    footer: answered ? 'Tap Next Question to keep playing' : 'Test your gut instinct — 50/50 odds',
  });
  return { ...v2Payload({ container, actionRows: [new ActionRowBuilder().addComponents(buttons)] }), allowedMentions: { parse: [] } };
}

// --- Number Guessing (1-100) ---
function createNumberGuess(ownerId) {
  const now = Date.now();
  pruneGames(numberGuessGames, now);
  const id = crypto.randomBytes(4).toString('hex');
  const game = { id, ownerId, secret: Math.floor(Math.random() * 100) + 1, min: 1, max: 100, tries: 0, maxTries: 7, history: [], status: 'playing', expiresAt: now + GAME_TTL_MS };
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
  if (!Number.isFinite(num) || num < 1 || num > 100) return { error: 'Enter a valid whole number between `1` and `100`.' };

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

  if (game.status === 'playing' && game.tries >= game.maxTries) game.status = 'lost';
  game.expiresAt = Date.now() + GAME_TTL_MS;
  return { game };
}

function buildNumberGuessPayload(game, streakInfo = null) {
  const over = game.status !== 'playing';
  const streakLine = over ? formatStreakLine(streakInfo) : '';
  const header =
    game.status === 'won'
      ? '## 🎯 Number Guess — Bullseye!'
      : game.status === 'lost'
        ? '## 💥 Number Guess — Out of Tries'
        : '## 🎯 Number Guess · 1–100';
  const color = game.status === 'won' ? COLORS.SUCCESS : game.status === 'lost' ? COLORS.DANGER : COLORS.CYAN;
  const triesDots = `${'●'.repeat(Math.max(0, game.maxTries - game.tries))}${'○'.repeat(Math.min(game.maxTries, game.tries))}`;
  const body =
    (game.status === 'won'
      ? `🎉 Nailed **${game.secret}** in \`${game.tries}/${game.maxTries}\` tries!`
      : game.status === 'lost'
        ? `The secret number was **${game.secret}**.`
        : `${buildRangeGauge(game.min, game.max, 12)}\n**Window:** \`${game.min}\` – \`${game.max}\` · **Tries:** \`${triesDots}\``) +
    (game.history.length > 0 ? `\n**Trail:** ${game.history.map((h) => `\`${h}\``).join(' ')}` : '') +
    (streakLine ? `\n${streakLine}` : '');

  const buttons = [
    new ButtonBuilder()
      .setCustomId(`ng_guess:${game.id}`)
      .setLabel('Enter Guess')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(over),
  ];
  if (over) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId('game_next:guess:all')
        .setLabel('Play Again')
        .setStyle(ButtonStyle.Success)
    );
  }

  const container = buildContainer({
    color,
    header,
    sections: [body],
    footer: over ? 'Tap Play Again for a new secret number' : '↑ means higher · ↓ means lower',
  });
  return v2Payload({ container, actionRows: [new ActionRowBuilder().addComponents(buttons)] });
}

// --- Would You Rather (60+ dilemmas, anti-repeat) ---
function createWyr(historyKey = 'wyr') {
  const now = Date.now();
  pruneGames(wyrGames, now);
  const id = crypto.randomBytes(4).toString('hex');
  const pair = pickNonRepeating(WYR_BANK, `wyr:${historyKey}`);
  const game = { id, optA: pair[0], optB: pair[1], votesA: new Set(), votesB: new Set(), expiresAt: now + 30 * 60_000 };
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
    new ButtonBuilder().setCustomId(`wyr_vote:${game.id}:1`).setLabel('Option B').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('game_next:wyr:all').setLabel('Next').setStyle(ButtonStyle.Success)
  );

  const container = buildContainer({
    color: COLORS.PINK,
    header: '## 🤔 Would You Rather',
    sections: [
      `🅰️ **${game.optA}**\n\`${buildBar(pctA, 100, 10, '🟦', '⬛')}\` **${pctA}%** (\`${a}\`)\n\n` +
      `🅱️ **${game.optB}**\n\`${buildBar(pctB, 100, 10, '🟪', '⬛')}\` **${pctB}%** (\`${b}\`)`,
    ],
    footer: `${total} total vote(s) · Tap A or B to vote`,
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
  createScramble,
  getScramble,
  guessScrambleWord,
  giveUpScramble,
  buildScramblePayload,
  createTrivia,
  answerTrivia,
  buildTriviaPayload,
  createTrueFalse,
  answerTrueFalse,
  buildTrueFalsePayload,
  createNumberGuess,
  getNumberGuess,
  submitNumberGuess,
  buildNumberGuessPayload,
  createWyr,
  voteWyr,
  buildWyrPayload,
  formatStreakLine,
  scrambleWord,
};
