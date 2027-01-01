'use strict';

const dns = require('dns');
const net = require('node:net');
dns.setDefaultResultOrder('ipv4first');
if (typeof net.setDefaultAutoSelectFamily === 'function') {
  net.setDefaultAutoSelectFamily(false);
}

const { REST, Routes } = require('discord.js');
const { config, requireBotCredentials } = require('./config');
const { loadCommands } = require('./utils/loader');

async function deploy() {
  requireBotCredentials({ requireClientId: true });

  const forceGlobal = process.argv.includes('--global');
  const commands = loadCommands().map((cmd) => cmd.data.toJSON());
  const rest = new REST({ version: '10', timeout: 25_000, retries: 2 }).setToken(config.token);
  rest.on('rateLimited', (info) => {
    console.warn(`[deploy-commands] Rate limited on ${info.route} — waiting ${Math.ceil(info.timeToReset / 1000)}s...`);
  });
  const startedAt = Date.now();

  if (!forceGlobal && config.guildId) {
    console.log(`Registering ${commands.length} slash command(s) to guild ${config.guildId}...`);
    await rest.put(Routes.applicationGuildCommands(config.clientId, config.guildId), {
      body: commands,
    });
    console.log(`Guild slash commands registered in ${((Date.now() - startedAt) / 1000).toFixed(1)}s.`);
    return;
  }

  console.log(`Registering ${commands.length} global slash command(s)...`);
  await rest.put(Routes.applicationCommands(config.clientId), { body: commands });
  console.log(`Global slash commands registered in ${((Date.now() - startedAt) / 1000).toFixed(1)}s.`);

  if (forceGlobal && config.guildId) {
    console.log(`Clearing guild-scoped commands in ${config.guildId} to prevent duplicate entries...`);
    await rest.put(Routes.applicationGuildCommands(config.clientId, config.guildId), {
      body: [],
    });
    console.log('Guild-scoped duplicate commands cleared.');
  }
}

deploy().catch((error) => {
  console.error('[deploy-commands] Failed:', error);
  process.exit(1);
});
