'use strict';

const { SlashCommandBuilder } = require('discord.js');
const { setAfk } = require('../db/repository');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('fun')
    .setDescription('AFK status and avatar memes.')
    .addStringOption((opt) =>
      opt
        .setName('menu')
        .setDescription('Action')
        .setRequired(true)
        .addChoices(
          { name: 'AFK', value: 'afk' },
          { name: 'Gun', value: 'gun' }
        )
    )
    .addStringOption((opt) =>
      opt.setName('reason').setDescription('AFK reason.')
    )
    .addUserOption((opt) =>
      opt.setName('user').setDescription('Target member for Gun.')
    ),

  async execute(interaction) {
    const sub = interaction.options.getString('menu', true);

    if (sub === 'afk') {
      const reason = interaction.options.getString('reason') || 'AFK';
      const saved = await setAfk(interaction.guildId, interaction.user.id, reason);
      await interaction.reply({
        content: `AFK set: **${saved.reason}**`,
      });
      return;
    }

    const target = interaction.options.getUser('user') || interaction.user;
    const avatarUrl = target.displayAvatarURL({ extension: 'png', size: 512 });
    const memeUrl = `https://api.popcat.xyz/gun?image=${encodeURIComponent(avatarUrl)}`;

    const container = buildContainer({
      color: COLORS.WARNING,
      header: `## ${target.username}`,
      mediaUrl: memeUrl,
    });
    await interaction.reply(v2Payload({ container }));
  },
};
