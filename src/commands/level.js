'use strict';

const {
  ActionRowBuilder,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
} = require('discord.js');
const {
  calculateDailyReward,
  claimDailyXp,
  getLeaderboard,
  getLevelRoles,
  getUserLevel,
  getXpIgnoredChannels,
} = require('../db/repository');
const { getActiveXpBoost, sendLevelUpAnnouncement, syncMemberLevelRoles } = require('../features/leveling');
const { getCachedGuildSettings } = require('../social/cache');
const { buildUserLevelContainer } = require('./user');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

function buildLeaderboardMenu() {
  const select = new StringSelectMenuBuilder()
    .setCustomId('lb_view')
    .setPlaceholder('View')
    .addOptions([
      { label: 'Top 5', value: 'top_5' },
      { label: 'Top 10', value: 'top_10' },
      { label: 'Top 20', value: 'top_20' },
      { label: 'My Rank', value: 'self_rank' },
    ]);

  return new ActionRowBuilder().addComponents(select);
}

async function buildLeaderboardContainer(guild, userId, limit = 10) {
  const [rows, selfStats, settings] = await Promise.all([
    getLeaderboard(guild.id, limit),
    getUserLevel(guild.id, userId),
    getCachedGuildSettings(guild.id).catch(() => null),
  ]);
  const boost = getActiveXpBoost(settings);
  const boostBanner = boost.active
    ? `**XP Boost Event:** \`${boost.multiplier}x\`${boost.label ? ` · ${boost.label}` : ''} · ends <t:${Math.floor(boost.expiresAt.getTime() / 1000)}:R>`
    : null;

  if (rows.length === 0) {
    const sections = boostBanner ? [boostBanner, 'No XP recorded yet.'] : ['No XP recorded yet.'];
    return buildContainer({
      color: COLORS.GOLD,
      header: `## Leaderboard — ${guild.name}`,
      sections,
    });
  }

  const lines = rows.map(
    (entry) => `\`#${String(entry.rank).padStart(2, '0')}\` <@${entry.userId}> · Lv \`${entry.level}\` · \`${entry.xp.toLocaleString()}\``
  );
  const selfRank = selfStats.rank ? `#${selfStats.rank}` : '—';
  const sections = boostBanner ? [boostBanner, lines.join('\n')] : [lines.join('\n')];

  return buildContainer({
    color: COLORS.GOLD,
    header: `## Leaderboard — Top ${rows.length}`,
    thumbnailUrl: guild.iconURL({ size: 256 }),
    sections,
    footer: `You: ${selfRank} · Lv ${selfStats.level} · ${selfStats.xp.toLocaleString()} XP`,
  });
}

module.exports = {
  buildLeaderboardMenu,
  buildLeaderboardContainer,
  data: new SlashCommandBuilder()
    .setName('level')
    .setDescription('XP rank, leaderboard, daily streak, and rewards.')
    .addStringOption((opt) =>
      opt
        .setName('menu')
        .setDescription('Section to view')
        .setRequired(true)
        .addChoices(
          { name: 'Rank', value: 'rank' },
          { name: 'Leaderboard', value: 'leaderboard' },
          { name: 'Daily', value: 'daily' },
          { name: 'Rewards', value: 'rewards' }
        )
    )
    .addUserOption((opt) =>
      opt.setName('user').setDescription('Target member for Rank.')
    ),

  async execute(interaction) {
    const sub = interaction.options.getString('menu', true);

    if (sub === 'rank') {
      await interaction.deferReply();
      const target = interaction.options.getUser('user') || interaction.user;
      const container = await buildUserLevelContainer(interaction.guildId, target);
      await interaction.editReply(v2Payload({ container }));
      return;
    }

    if (sub === 'leaderboard') {
      await interaction.deferReply();
      const container = await buildLeaderboardContainer(interaction.guild, interaction.user.id, 10);
      await interaction.editReply(v2Payload({ container, actionRows: [buildLeaderboardMenu()] }));
      return;
    }

    if (sub === 'daily') {
      await interaction.deferReply();
      const result = await claimDailyXp(interaction.guildId, interaction.user.id);
      if (!result.claimed) {
        const nextTs = Math.floor(result.nextClaimAt.getTime() / 1000);
        await interaction.editReply({
          content: `Already claimed. Next claim <t:${nextTs}:R> · Streak \`${result.streak}d\`.`,
        });
        return;
      }

      let unlockedRoles = [];
      if (result.leveledUp) {
        const member = interaction.member || await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
        const synced = await syncMemberLevelRoles(interaction.guild, member, result.level, {
          reason: `Reached level ${result.level}`,
        });
        unlockedRoles = synced.added;
        await sendLevelUpAnnouncement({
          guild: interaction.guild,
          user: interaction.user,
          member,
          level: result.level,
          fallbackChannel: interaction.channel,
          unlockedRoles,
        });
      }

      const streakSuffix = result.streak >= 10
        ? ' (MAX)'
        : ` · Next: \`+${calculateDailyReward(result.streak + 1)} XP\``;
      const sections = [
        `**+${result.rewardXp} XP** · Streak \`${result.streak}d\`${streakSuffix}\n**Lv** \`${result.level}\` · **Total** \`${result.xp.toLocaleString()} XP\``,
      ];
      if (result.leveledUp) {
        const bonus = unlockedRoles.length > 0 ? `\nUnlocked: ${unlockedRoles.join(', ')}` : '';
        sections.push(`Level up: \`${result.previousLevel}\` → \`${result.level}\`${bonus}`);
      }

      const container = buildContainer({
        color: COLORS.GOLD,
        header: '## Daily Claimed',
        sections,
        footer: 'Daily streak climbs every day up to Day 10 (+750 XP)',
      });
      await interaction.editReply(v2Payload({ container }));
      return;
    }

    await interaction.deferReply({ flags: EPHEMERAL });
    const [rewards, ignored] = await Promise.all([
      getLevelRoles(interaction.guildId),
      getXpIgnoredChannels(interaction.guildId),
    ]);
    const rewardText = rewards.length > 0
      ? rewards.map((r) => `Lv \`${r.level}\` → <@&${r.roleId}>`).join('\n')
      : 'None configured.';
    const ignoredText = ignored.length > 0 ? ignored.map((id) => `<#${id}>`).join(', ') : 'None.';

    const container = buildContainer({
      color: COLORS.GOLD,
      header: '## Level Rewards',
      sections: [`**Roles**\n${rewardText}`, `**Ignored Channels**\n${ignoredText}`],
    });
    await interaction.editReply(v2Payload({ container, ephemeral: true }));
  },
};
