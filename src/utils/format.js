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

function formatElapsed(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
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

function formatExactElapsed(fromMs, toMs = Date.now()) {
  const start = new Date(Number(fromMs));
  const end = new Date(Number(toMs));
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
    return 'today';
  }

  let years = end.getUTCFullYear() - start.getUTCFullYear();
  let months = end.getUTCMonth() - start.getUTCMonth();
  let days = end.getUTCDate() - start.getUTCDate();

  if (days < 0) {
    months -= 1;
    const prevMonthEnd = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 0));
    days += prevMonthEnd.getUTCDate();
  }
  if (months < 0) {
    years -= 1;
    months += 12;
  }

  const parts = [];
  if (years > 0) parts.push(`${years} ${years === 1 ? 'year' : 'years'}`);
  if (months > 0) parts.push(`${months} ${months === 1 ? 'month' : 'months'}`);
  if (days > 0) parts.push(`${days} ${days === 1 ? 'day' : 'days'}`);

  if (parts.length === 0) {
    const diffMin = Math.floor((end.getTime() - start.getTime()) / 60_000);
    if (diffMin < 60) return `${Math.max(1, diffMin)} ${diffMin <= 1 ? 'minute' : 'minutes'}`;
    const diffHr = Math.floor(diffMin / 60);
    return `${diffHr} ${diffHr === 1 ? 'hour' : 'hours'}`;
  }
  if (parts.length === 1) return parts[0];
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts[0]}, ${parts[1]}, and ${parts[2]}`;
}

function formatCreatedDetail(createdMs) {
  const ts = Math.floor(Number(createdMs) / 1000);
  if (!Number.isFinite(ts) || ts <= 0) return 'Unknown';
  return `<t:${ts}:f>\n(${formatExactElapsed(createdMs)} ago)`;
}

function formatJoinedDetail(joinedMs, serverCreatedMs = 0) {
  if (!joinedMs) return 'Not in server';
  const ts = Math.floor(Number(joinedMs) / 1000);
  const elapsed = `${formatExactElapsed(joinedMs)} ago`;
  if (serverCreatedMs && Number(joinedMs) >= Number(serverCreatedMs)) {
    const daysAfter = Math.floor((Number(joinedMs) - Number(serverCreatedMs)) / 86_400_000);
    const afterLabel = daysAfter === 0
      ? 'day 1 of server'
      : `${daysAfter.toLocaleString()} ${daysAfter === 1 ? 'day' : 'days'} after server created`;
    return `<t:${ts}:f>\n(${elapsed} · ${afterLabel})`;
  }
  return `<t:${ts}:f>\n(${elapsed})`;
}

module.exports = {
  formatDuration,
  formatElapsed,
  buildProgressBar,
  parseDurationMs,
  formatExactElapsed,
  formatCreatedDetail,
  formatJoinedDetail,
};
