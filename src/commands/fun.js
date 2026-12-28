'use strict';

const { SlashCommandBuilder } = require('discord.js');
const { setAfk } = require('../db/repository');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('fun')
    .setDescription('Fun & social commands (AFK status, avatar memes).')
    .addStringOption((opt) =>
      opt
        .setName('menu')
        .setDescription('Pick a fun command')
        .setRequired(true)
        .addChoices(
          { name: 'AFK — Set AFK status (optional reason)', value: 'afk' },
          { name: 'Gun — Avatar meme (optional user)', value: 'gun' }
        )
    )
    .addStringOption((opt) =>
      opt.setName('reason').setDescription('Optional AFK reason (for AFK).')
    )
    .addUserOption((opt) =>
      opt.setName('user').setDescription('Target member (for Gun meme).')
    ),

  async execute(interaction) {
    const sub = interaction.options.getString('menu', true);

    if (sub === 'afk') {
      const reason = interaction.options.getString('reason') || 'AFK';
      const saved = await setAfk(interaction.guildId, interaction.user.id, reason);
      await interaction.reply({
        content: `Sip, status AFK kamu aktif! Alasan: **${saved.reason}**\n*(Otomatis dicabut begitu kamu chat lagi.)*`,
      });
      return;
    }

    const target = interaction.options.getUser('user') || interaction.user;
    const avatarUrl = target.displayAvatarURL({ extension: 'png', size: 512 });
    const memeUrl = `https://api.popcat.xyz/gun?image=${encodeURIComponent(avatarUrl)}`;

    const container = buildContainer({
      color: COLORS.WARNING,
      header: `## 🔫 ${target.username} says hands up!`,
      mediaUrl: memeUrl,
      footer: `Requested by ${interaction.user.tag}`,
    });
    await interaction.reply(v2Payload({ container }));
  },
};
