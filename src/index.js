'use strict';

const dns = require('node:dns');
const net = require('node:net');
dns.setDefaultResultOrder('ipv4first');
if (typeof net.setDefaultAutoSelectFamily === 'function') {
  net.setDefaultAutoSelectFamily(false);
}

const { Client, Collection, GatewayIntentBits, Partials } = require('discord.js');
const { config, requireBotCredentials } = require('./config');
const { closePool, ensureSchema } = require('./db/pool');
const { destroyAll } = require('./music/manager');
const { destroyAllTts } = require('./features/tts');
const { flushPendingMessageWrites } = require('./features/messageCache');
const { initLavalink } = require('./music/lavalink');
const { loadCommands, loadEvents } = require('./utils/loader');
const { startHealthServer } = require('./utils/healthServer');

let shuttingDown = false;
let healthServer = null;

async function shutdown(client, signal) {
  if (shuttingDown) return;
  shuttingDown = true;

  console.log(`[bot] Received ${signal}. Shutting down gracefully...`);
  try {
    healthServer?.close?.();
  } catch {
    // Ignore close errors
  }
  destroyAll();
  destroyAllTts();
  try {
    client.destroy();
  } catch {
    // Ignore destroy errors
  }
  await flushPendingMessageWrites().catch(() => {});
  await closePool().catch(() => {});
  process.exit(0);
}

async function main() {
  requireBotCredentials();

  await ensureSchema();
  console.log('[db] Isolated discord_bot schema verified.');

  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildModeration,
      GatewayIntentBits.GuildInvites,
      GatewayIntentBits.GuildEmojisAndStickers,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.GuildMessageReactions,
      GatewayIntentBits.GuildVoiceStates,
      GatewayIntentBits.MessageContent,
    ],
    partials: [Partials.Message, Partials.Channel, Partials.Reaction],
    allowedMentions: { parse: ['users'], repliedUser: false },
    rest: { timeout: 15_000, retries: 2 },
  });

  client.rest.on('rateLimited', (info) => {
    console.warn(`[rest] Rate limited on ${info.route} (${info.timeToReset}ms, global=${info.global})`);
  });

  client.commands = new Collection();
  for (const command of loadCommands()) {
    client.commands.set(command.data.name, command);
  }

  for (const event of loadEvents()) {
    if (event.once) {
      client.once(event.name, (...args) => event.execute(...args));
    } else {
      client.on(event.name, (...args) => event.execute(...args));
    }
  }

  process.on('SIGINT', () => shutdown(client, 'SIGINT'));
  process.on('SIGTERM', () => shutdown(client, 'SIGTERM'));

  initLavalink(client);
  healthServer = startHealthServer(client);
  await client.login(config.token);
}

main().catch((error) => {
  console.error('[bot] Fatal startup error:', error);
  process.exit(1);
});
