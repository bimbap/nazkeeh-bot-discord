'use strict';

function computeUserBadges({
  stats = {},
  repCount = 0,
  marriage = null,
  joinedTimestamp = null,
  now = Date.now(),
} = {}) {
  const badges = [];
  const level = Number(stats?.level) || 0;
  const messagesCount = Number(stats?.messagesCount) || 0;
  const dailyStreak = Number(stats?.dailyStreak) || 0;
  const rep = Number(repCount) || 0;

  if (level >= 15) {
    badges.push({ id: 'legend', label: 'Server Legend', detail: 'Reached Level 15+' });
  } else if (level >= 5) {
    badges.push({ id: 'regular', label: 'Server Regular', detail: 'Reached Level 5+' });
  }

  if (messagesCount >= 100) {
    badges.push({ id: 'chatterbox', label: 'Chatterbox', detail: 'Sent 100+ tracked messages' });
  }

  if (dailyStreak >= 7) {
    badges.push({ id: 'streak_master', label: 'Streak Master', detail: '7+ day daily claim streak' });
  }

  if (rep >= 5) {
    badges.push({ id: 'respected', label: 'Respected', detail: 'Received 5+ reputation points' });
  }

  if (joinedTimestamp && now - Number(joinedTimestamp) >= 365 * 86_400_000) {
    badges.push({ id: 'og', label: 'OG Member', detail: 'In the server for 1+ year' });
  }

  if (marriage) {
    badges.push({ id: 'married', label: 'Married', detail: 'Currently partnered' });
  }

  if (badges.length === 0) {
    badges.push({ id: 'newcomer', label: 'Newcomer', detail: 'Just getting started' });
  }

  return badges;
}

module.exports = {
  computeUserBadges,
};
