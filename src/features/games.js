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

module.exports = {
  createConnect4,
  dropConnect4,
  forfeitConnect4,
  checkConnect4Winner,
  buildConnect4Payload,
  createMinesweeper,
  revealMinesweeper,
  buildMinesweeperPayload,
};
