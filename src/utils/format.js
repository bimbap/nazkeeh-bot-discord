'use strict';

function formatDuration(seconds) {
  const total = Number(seconds);
  if (!Number.isFinite(total) || total <= 0) return 'Live / Unknown';

  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = Math.floor(total % 60);

  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function buildProgressBar(current, total, width = 10) {
  const safeTotal = Math.max(1, Number(total) || 1);
  const ratio = Math.min(1, Math.max(0, (Number(current) || 0) / safeTotal));
  const filled = Math.round(ratio * width);
  return `${'▰'.repeat(filled)}${'▱'.repeat(width - filled)}`;
}

function parseDurationMs(input) {
  const text = String(input || '').trim().toLowerCase();
  if (!text) return null;
  const regex = /(\d+)\s*(d|h|m|s)/g;
  const units = { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1_000 };
  let total = 0;
  let matched = '';
  let m;
  while ((m = regex.exec(text)) !== null) {
    total += Number(m[1]) * units[m[2]];
    matched += m[0];
  }
  if (!matched || matched.replace(/\s+/g, '') !== text.replace(/\s+/g, '')) return null;
  return total > 0 ? total : null;
}

module.exports = {
  formatDuration,
  buildProgressBar,
  parseDurationMs,
};
