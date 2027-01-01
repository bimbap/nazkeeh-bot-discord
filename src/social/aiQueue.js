'use strict';

const AI_QUEUE_MAX_PENDING = 3;
const AI_QUEUE_MIN_GAP_MS = 2500;
const AI_QUEUE_TTL_MS = 15_000;

const guildQueues = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getGuildState(guildId) {
  const key = String(guildId || 'global');
  let state = guildQueues.get(key);
  if (!state) {
    state = {
      running: false,
      activeUserId: null,
      lastFinishedAt: 0,
      queue: [],
    };
    guildQueues.set(key, state);
  }
  return state;
}

function pruneIdleQueues() {
  if (guildQueues.size <= 500) return;
  for (const [key, state] of guildQueues.entries()) {
    if (!state.running && state.queue.length === 0) {
      guildQueues.delete(key);
    }
    if (guildQueues.size <= 400) break;
  }
}

async function drainGuildQueue(guildId, minGapMs, ttlMs) {
  const state = getGuildState(guildId);
  if (state.running) return;
  state.running = true;

  try {
    while (state.queue.length > 0) {
      const entry = state.queue.shift();
      const gap = entry.minGapMs ?? minGapMs;
      const ttl = entry.ttlMs ?? ttlMs;
      const elapsedSinceLast = state.lastFinishedAt > 0 ? Date.now() - state.lastFinishedAt : gap;
      const waitMs = Math.max(0, gap - elapsedSinceLast);

      if (waitMs > 0) {
        await sleep(waitMs);
      }

      if (Date.now() - entry.enqueuedAt > ttl) {
        entry.resolve({ status: 'expired', result: null });
        continue;
      }

      state.activeUserId = entry.userId;
      await Promise.resolve().then(() => entry.onStart?.()).catch(() => {});

      let result = null;
      try {
        result = await entry.run();
      } catch {
        result = null;
      } finally {
        state.lastFinishedAt = Date.now();
        state.activeUserId = null;
      }

      entry.resolve({ status: 'ok', result });
    }
  } finally {
    state.running = false;
    state.activeUserId = null;
    pruneIdleQueues();
  }
}

/**
 * Enqueue a Gemini AI reply task onto a per-guild serial FIFO queue.
 * Prevents parallel bursts while dropping stale entries past TTL.
 */
function enqueueAiTask({
  guildId,
  userId,
  run,
  onQueued,
  onStart,
  maxPending = AI_QUEUE_MAX_PENDING,
  minGapMs = AI_QUEUE_MIN_GAP_MS,
  ttlMs = AI_QUEUE_TTL_MS,
  onlyIfIdle = false,
}) {
  const state = getGuildState(guildId);
  const uid = String(userId || '');

  const willWait =
    state.running ||
    (state.lastFinishedAt > 0 && Date.now() - state.lastFinishedAt < minGapMs);

  if (onlyIfIdle && willWait) {
    return Promise.resolve({ status: 'busy', result: null });
  }

  if (uid && (state.activeUserId === uid || state.queue.some((item) => item.userId === uid))) {
    return Promise.resolve({ status: 'user_pending', result: null });
  }

  if (state.queue.length >= maxPending) {
    return Promise.resolve({ status: 'full', result: null });
  }

  return new Promise((resolve) => {
    state.queue.push({
      userId: uid,
      enqueuedAt: Date.now(),
      minGapMs,
      ttlMs,
      run,
      onStart,
      resolve,
    });

    if (willWait) {
      Promise.resolve().then(() => onQueued?.()).catch(() => {});
    }

    drainGuildQueue(guildId, minGapMs, ttlMs);
  });
}

function _resetAiQueuesForTest() {
  guildQueues.clear();
}

module.exports = {
  AI_QUEUE_MAX_PENDING,
  AI_QUEUE_MIN_GAP_MS,
  AI_QUEUE_TTL_MS,
  enqueueAiTask,
  _resetAiQueuesForTest,
};
