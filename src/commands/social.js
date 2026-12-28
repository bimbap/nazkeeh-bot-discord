'use strict';

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  SlashCommandBuilder,
} = require('discord.js');
const {
  deleteMarriage,
  getMarriage,
  getReputation,
  getTopReputations,
  getUserLevel,
  giveReputation,
} = require('../db/repository');
const { computeUserBadges } = require('../features/badges');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('social')
    .setDescription('Reputation, marriage proposals, and member badges.')
    .addSubcommand((sub) =>
      sub
        .setName('rep')
        .setDescription('Give +1 reputation to a member (12h cooldown).')
        .addUserOption((opt) =>
          opt.setName('user').setDescription('Member to appreciate.').setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub.setName('rep-board').setDescription('View the top reputation leaderboard.')
    )
    .addSubcommand((sub) =>
      sub
        .setName('marry')
        .setDescription('Send a marriage proposal to another member.')
        .addUserOption((opt) =>
          opt.setName('user').setDescription('Member to propose to.').setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub.setName('divorce').setDescription('End your current server marriage.')
    )
    .addSubcommand((sub) =>
      sub
        .setName('badges')
        .setDescription('View achievement badges earned from server stats.')
        .addUserOption((opt) =>
          opt.setName('user').setDescription('Member to inspect (default: you).')
        )
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guildId;

    if (sub === 'rep') {
      const target = interaction.options.getUser('user', true);
      if (target.id === interaction.user.id) {
        await interaction.reply({ content: 'You cannot give reputation to yourself.', flags: EPHEMERAL });
        return;
      }
      if (target.bot) {
        await interaction.reply({ content: 'You cannot give reputation to a bot.', flags: EPHEMERAL });
        return;
      }
      await interaction.deferReply();
      const res = await giveReputation(guildId, interaction.user.id, target.id);
      if (!res.ok) {
        await interaction.editReply({
          content: `Your rep is on cooldown. Try again <t:${Math.ceil(res.retryAtMs / 1000)}:R>.`,
        });
        return;
      }
      const container = buildContainer({
        color: COLORS.SUCCESS,
        header: '## Reputation Given',
        sections: [
          `${interaction.user} gave **+1 Rep** to ${target}.\n**Total Rep:** \`${res.repCount}\``,
        ],
      });
      await interaction.editReply({
        ...v2Payload({ container }),
        allowedMentions: { parse: [] },
      });
      return;
    }

    if (sub === 'rep-board') {
      await interaction.deferReply();
      const top = await getTopReputations(guildId, 10);
      if (top.length === 0) {
        const container = buildContainer({
          color: COLORS.NEUTRAL,
          header: '## Reputation Leaderboard',
          sections: ['No reputation points yet. Use `/social rep @user` to appreciate someone.'],
        });
        await interaction.editReply(v2Payload({ container }));
        return;
      }
      const lines = top.map(
        (r, i) => `\`${String(i + 1).padStart(2, '0')}\` <@${r.userId}> — \`${r.repCount}\` rep`
      );
      const container = buildContainer({
        color: COLORS.GOLD,
        header: '## Reputation Leaderboard',
        sections: [lines.join('\n')],
        footer: interaction.guild.name,
      });
      await interaction.editReply({
        ...v2Payload({ container }),
        allowedMentions: { parse: [] },
      });
      return;
    }

    if (sub === 'marry') {
      const target = interaction.options.getUser('user', true);
      if (target.id === interaction.user.id) {
        await interaction.reply({ content: 'You cannot propose to yourself.', flags: EPHEMERAL });
        return;
      }
      if (target.bot) {
        await interaction.reply({ content: 'You cannot marry a bot.', flags: EPHEMERAL });
        return;
      }

      const [selfMarriage, targetMarriage] = await Promise.all([
        getMarriage(guildId, interaction.user.id),
        getMarriage(guildId, target.id),
      ]);
      if (selfMarriage) {
        await interaction.reply({
          content: `You are already married to <@${selfMarriage.partnerId}>.`,
          flags: EPHEMERAL,
        });
        return;
      }
      if (targetMarriage) {
        await interaction.reply({
          content: `${target} is already married.`,
          flags: EPHEMERAL,
        });
        return;
      }

      const container = buildContainer({
        color: COLORS.BRAND,
        header: '## Marriage Proposal',
        sections: [
          `${interaction.user} proposed to ${target}.\nDo you accept?`,
        ],
        footer: `Waiting for ${target.username}`,
      });
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`marry_accept:${interaction.user.id}:${target.id}`)
          .setLabel('Accept')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(`marry_decline:${interaction.user.id}:${target.id}`)
          .setLabel('Decline')
          .setStyle(ButtonStyle.Danger)
      );
      await interaction.reply({
        ...v2Payload({ container, actionRows: [row] }),
        allowedMentions: { parse: [], users: [target.id] },
      });
      return;
    }

    if (sub === 'divorce') {
      const formerPartnerId = await deleteMarriage(guildId, interaction.user.id);
      if (!formerPartnerId) {
        await interaction.reply({ content: 'You are not currently married in this server.', flags: EPHEMERAL });
        return;
      }
      const container = buildContainer({
        color: COLORS.NEUTRAL,
        header: '## Marriage Ended',
        sections: [`${interaction.user} and <@${formerPartnerId}> are no longer partnered.`],
      });
      await interaction.reply({
        ...v2Payload({ container }),
        allowedMentions: { parse: [] },
      });
      return;
    }

    // sub === 'badges'
    const target = interaction.options.getUser('user') || interaction.user;
    await interaction.deferReply();
    const [stats, rep, marriage, member] = await Promise.all([
      getUserLevel(guildId, target.id),
      getReputation(guildId, target.id),
      getMarriage(guildId, target.id),
      interaction.guild.members.fetch(target.id).catch(() => null),
    ]);
    const badges = computeUserBadges({
      stats,
      repCount: rep.repCount,
      marriage,
      joinedTimestamp: member?.joinedTimestamp || null,
    });
    const lines = badges.map((b) => `\`${b.label}\` — ${b.detail}`);
    const container = buildContainer({
      color: COLORS.GOLD,
      header: `## ${target.username} — Badges (${badges.length})`,
      thumbnailUrl: target.displayAvatarURL({ size: 256 }),
      sections: [lines.join('\n')],
      footer: `Lv ${stats.level} · Rep ${rep.repCount} · Streak ${stats.dailyStreak}d`,
    });
    await interaction.editReply(v2Payload({ container }));
  },
};
