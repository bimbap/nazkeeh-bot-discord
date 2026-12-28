'use strict';

const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

const DAILY_QUESTIONS = [
  'What song has been stuck in your head lately?',
  'If you could master any skill overnight, what would you pick?',
  'What game do you always come back to no matter how many new ones release?',
  'Coffee, tea, matcha, or just cold water?',
  'What is a small habit that genuinely improved your daily life?',
  'Late night productivity or early morning focus?',
  'What movie or anime do you wish you could watch again for the first time?',
  'If you had to eat only one meal for a whole week, what would it be?',
  'What is the most underrated app or website you use regularly?',
  'Do you prefer rainy days indoors or sunny days outdoors?',
  'What was the first video game you ever got hooked on?',
  'What is a hill you are willing to die on (harmless opinion)?',
  'Dream travel destination if budget was unlimited?',
  'Headphones/IEMs or speakers when chilling at your desk?',
  'What is the best advice someone has ever given you?',
  'If you could live in any fictional universe, which one and why?',
  'Sweet snacks or savory snacks while gaming/working?',
  'What is something popular right now that you still do not get the hype for?',
  'Do you finish games/shows you start, or drop them quickly if bored?',
  'What is one goal you want to finish before this month ends?',
  'PC, console, or mobile gaming — where do you spend the most hours?',
  'What is the weirdest food combo that actually tastes good?',
  'If you could rewind one day from this year just to relive it, which day?',
  'Night owl or early bird — and do you wish it were the opposite?',
  'What is a nostalgia song that instantly takes you back to school days?',
  'If you could instantly learn one new language, which would you pick?',
  'Dark mode everywhere or do you actually use light mode for anything?',
  'What is the funniest bug or glitch you have ever seen in a game?',
  'Beach vacation, mountain cabin, or big city trip?',
  'What is your go-to comfort food when you are tired?',
  'If you could bring back one discontinued snack, drink, or product, what would it be?',
  'Solo queue chaos or full squad comms?',
  'What hobby did you start recently or want to try soon?',
  'Subbed or dubbed when watching anime/foreign movies?',
  'What is one thing on your desk right now that you cannot live without?',
  'Do you prefer texting, voice notes, or just hopping in a call?',
  'What is the best concert, event, or hangout memory you have?',
  'Minimalist setup or cozy cluttered desk full of personality?',
  'What fictional character would make the worst roommate?',
  'If time froze for 24 hours just for you, what would you do?',
  'Cats, dogs, both, or a different pet entirely?',
  'What is a movie everyone loves that you still have not watched?',
  'Do you plan trips down to the hour or just wing it?',
  'What genre of music matches your mood right now?',
  'If you could rename this server for one day, what would you call it?',
];

function getWibDateKey(nowMs = Date.now()) {
  const wib = new Date(nowMs + 7 * 3600_000);
  const y = wib.getUTCFullYear();
  const m = String(wib.getUTCMonth() + 1).padStart(2, '0');
  const d = String(wib.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function pickDailyQuestion(dateKey = getWibDateKey()) {
  let hash = 0;
  const str = String(dateKey);
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  return DAILY_QUESTIONS[hash % DAILY_QUESTIONS.length];
}

function buildQotdPayload(question, dateKey = getWibDateKey()) {
  const container = buildContainer({
    color: COLORS.BRAND,
    header: '## Question of the Day',
    sections: [question],
    footer: `Daily Discussion · ${dateKey}`,
  });
  return {
    ...v2Payload({ container }),
    allowedMentions: { parse: [] },
  };
}

async function postQotdForGuild(client, guildId, channelId, dateKey = getWibDateKey()) {
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return false;
  const channel =
    guild.channels.cache.get(channelId) ||
    (await guild.channels.fetch(channelId).catch(() => null));
  if (!channel || !channel.isTextBased()) return false;

  const question = pickDailyQuestion(dateKey);
  const msg = await channel.send(buildQotdPayload(question, dateKey)).catch(() => null);
  if (!msg) return false;

  if (typeof msg.startThread === 'function') {
    await msg
      .startThread({
        name: `QOTD ${dateKey}`.slice(0, 100),
        autoArchiveDuration: 1440,
      })
      .catch(() => {});
  }
  return true;
}

module.exports = {
  DAILY_QUESTIONS,
  buildQotdPayload,
  getWibDateKey,
  pickDailyQuestion,
  postQotdForGuild,
};
