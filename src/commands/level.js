'use strict';

const {
  ActionRowBuilder,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
} = require('discord.js');
const {
  claimDailyXp,
  getEarnedLevelRoles,
  getLeaderboard,
  getLevelRoles,
  getUserLevel,
  getXpIgnoredChannels,
} = require('../db/repository');
const { buildUserLevelContainer } = require('./user');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

const MEDALS = ['🥇', '🥈', '🥉'];

function buildLeaderboardMenu() {
  const select = new StringSelectMenuBuilder()
    .setCustomId('lb_view')
    .setPlaceholder('Change leaderboard view...')
    .addOptions([
      { label: 'Top 5', value: 'top_5', emoji: '🏅' },
      { label: 'Top 10', value: 'top_10', emoji: '🏆' },
      { label: 'Top 20', value: 'top_20', emoji: '👑' },
      { label: 'My Rank & Progress', value: 'self_rank', emoji: '👤' },
    ]);

  return new ActionRowBuilder().addComponents(select);
}

async function buildLeaderboardContainer(guild, userId, limit = 10) {
  const [rows, selfStats] = await Promise.all([
    getLeaderboard(guild.id, limit),
    getUserLevel(guild.id, userId),
  ]);

  if (rows.length === 0) {
    return buildContainer({
      color: COLORS.GOLD,
      header: `## 🏆 ${guild.name} — XP Leaderboard`,
      sections: ['Nobody is on the leaderboard yet. Start chatting or claim `/level menu:Daily`!'],
    });
  }

  const lines = rows.map((entry, idx) => {
    const badge = MEDALS[idx] || `\`#${String(entry.rank).padStart(2, '0')}\``;
    return `${badge} <@${entry.userId}> — Level \`${entry.level}\` • \`${entry.xp.toLocaleString()} XP\``;
  });
  const selfRank = selfStats.rank ? `#${selfStats.rank}` : 'Unranked';

  return buildContainer({
    color: COLORS.GOLD,
    header: `## 🏆 ${guild.name} — Top ${rows.length} XP`,
    thumbnailUrl: guild.iconURL({ size: 256 }),
    sections: [lines.join('\n')],
    footer: `Your standing: ${selfRank} • Level ${selfStats.level} • ${selfStats.xp.toLocaleString()} XP`,
  });
}

module.exports = {
  buildLeaderboardMenu,
  buildLeaderboardContainer,
  data: new SlashCommandBuilder()
    .setName('level')
    .setDescription('XP leveling, daily streak rewards & leaderboard.')
    .addStringOption((opt) =>
      opt
        .setName('menu')
        .setDescription('Pick a leveling menu')
        .setRequired(true)
        .addChoices(
          { name: 'Rank — Check XP & level', value: 'rank' },
          { name: 'Leaderboard — Top 10 XP', value: 'leaderboard' },
          { name: 'Daily — Claim daily XP streak', value: 'daily' },
          { name: 'Rewards — Level roles & ignored channels', value: 'rewards' }
        )
    )
    .addUserOption((opt) =>
      opt.setName('user').setDescription('Target member for Rank (defaults to you).')
    ),

  async execute(interaction) {
    const sub = interaction.options.getString('menu', true);

    if (sub === 'rank') {
      const target = interaction.options.getUser('user') || interaction.user;
      const container = await buildUserLevelContainer(interaction.guildId, target);
      await interaction.reply(v2Payload({ container }));
      return;
    }

    if (sub === 'leaderboard') {
      const container = await buildLeaderboardContainer(interaction.guild, interaction.user.id, 10);
      await interaction.reply(v2Payload({ container, actionRows: [buildLeaderboardMenu()] }));
      return;
    }

    if (sub === 'daily') {
      const result = await claimDailyXp(interaction.guildId, interaction.user.id);
      if (!result.claimed) {
        const nextTs = Math.floor(result.nextClaimAt.getTime() / 1000);
        await interaction.reply({
          content: `Kamu sudah klaim hari ini! Bisa klaim lagi <t:${nextTs}:R>. (Streak: **${result.streak} hari**)`,
          flags: EPHEMERAL,
        });
        return;
      }

      const unlockedRoles = [];
      if (result.leveledUp && interaction.member) {
        const rewards = await getEarnedLevelRoles(interaction.guildId, result.level);
        for (const reward of rewards) {
          if (!interaction.member.roles.cache.has(reward.roleId)) {
            try {
              await interaction.member.roles.add(reward.roleId, `Reached level ${result.level}`);
              unlockedRoles.push(`<@&${reward.roleId}>`);
            } catch (error) {
              console.error('[daily] Role assign error:', error.message);
            }
          }
        }
      }

      const sections = [
        `Mantap ${interaction.user}, kamu dapat **+${result.rewardXp} XP**!\n**Streak:** 🔥 Day ${result.streak}\n**Level:** \`${result.level}\` • **Total XP:** \`${result.xp.toLocaleString()}\``,
      ];
      if (result.leveledUp) {
        const bonus = unlockedRoles.length > 0 ? `\nNew role(s): ${unlockedRoles.join(', ')}` : '';
        sections.push(`**🎉 Level Up!** \`${result.previousLevel}\` → **\`${result.level}\`**${bonus}`);
      }

      const container = buildContainer({
        color: COLORS.GOLD,
        header: '## 🎁 Daily XP Claimed',
        sections,
        footer: 'Claim daily to keep your streak up to +275 XP',
      });
      await interaction.reply(v2Payload({ container }));
      return;
    }

    const [rewards, ignored] = await Promise.all([
      getLevelRoles(interaction.guildId),
      getXpIgnoredChannels(interaction.guildId),
    ]);
    const rewardText = rewards.length > 0
      ? rewards.map((r) => `• Level \`${r.level}\` → <@&${r.roleId}>`).join('\n')
      : 'None configured.';
    const ignoredText = ignored.length > 0 ? ignored.map((id) => `<#${id}>`).join(', ') : 'None configured.';

    const container = buildContainer({
      color: COLORS.GOLD,
      header: '## ⚙️ Leveling Configuration',
      sections: [`**Level Reward Roles:**\n${rewardText}`, `**XP-Ignored Channels:**\n${ignoredText}`],
      footer: 'Admins can configure via /setup level-reward-* and /setup xp-*',
    });
    await interaction.reply(v2Payload({ container, ephemeral: true }));
  },
};
