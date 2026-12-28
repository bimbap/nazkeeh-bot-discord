'use strict';

const { SlashCommandBuilder } = require('discord.js');
const { setAfk } = require('../db/repository');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('fun')
    .setDescription('Fun & social commands (AFK status, avatar memes).')
    .addSubcommand((sub) =>
      sub
        .setName('afk')
        .setDescription('Set your AFK status (auto-cleared when you chat again).')
        .addStringOption((opt) => opt.setName('reason').setDescription('Optional AFK reason.'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('gun')
        .setDescription('Generate a playful gun meme using a member avatar.')
        .addUserOption((opt) => opt.setName('user').setDescription('Target member (defaults to you).'))
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();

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
