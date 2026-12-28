'use strict';

const { REST, Routes } = require('discord.js');
const { config, requireBotCredentials } = require('./config');
const { loadCommands } = require('./utils/loader');

async function deploy() {
  requireBotCredentials({ requireClientId: true });

  const commands = loadCommands().map((cmd) => cmd.data.toJSON());
  const rest = new REST({ version: '10' }).setToken(config.token);

  if (config.guildId) {
    console.log(`Registering ${commands.length} slash command(s) to guild ${config.guildId}...`);
    await rest.put(Routes.applicationGuildCommands(config.clientId, config.guildId), {
      body: commands,
    });
    console.log('Guild slash commands registered.');
    return;
  }

  console.log(`Registering ${commands.length} global slash command(s)...`);
  await rest.put(Routes.applicationCommands(config.clientId), { body: commands });
  console.log('Global slash commands registered (propagation may take up to 1 hour).');
}

deploy().catch((error) => {
  console.error('[deploy-commands] Failed:', error);
  process.exit(1);
});
