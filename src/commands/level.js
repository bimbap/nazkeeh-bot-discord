'use strict';

const {
  ActionRowBuilder,
  ChannelType,
  PermissionFlagsBits,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
} = require('discord.js');
const {
  addXpIgnoredChannel,
  claimDailyXp,
  getEarnedLevelRoles,
  getLeaderboard,
  getLevelRoles,
  getUserLevel,
  getXpIgnoredChannels,
  removeLevelRole,
  removeXpIgnoredChannel,
  setLevelRole,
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
      sections: ['Nobody is on the leaderboard yet. Start chatting or claim `/level daily`!'],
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
    .setDescription('XP leveling, daily streak rewards, leaderboard & admin config.')
    .addSubcommand((sub) =>
      sub
        .setName('rank')
        .setDescription('Check your or another member level and XP progress.')
        .addUserOption((opt) => opt.setName('user').setDescription('Target member (defaults to you).'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('leaderboard')
        .setDescription('Show the top XP members in this server.')
        .addIntegerOption((opt) =>
          opt.setName('limit').setDescription('Number of members (1-20).').setMinValue(1).setMaxValue(20)
        )
    )
    .addSubcommand((sub) => sub.setName('daily').setDescription('Claim your daily XP bonus and streak!'))
    .addSubcommand((sub) => sub.setName('rewards').setDescription('List level reward roles and ignored channels.'))
    .addSubcommand((sub) =>
      sub
        .setName('reward-add')
        .setDescription('[Admin] Grant a role automatically at a target level.')
        .addIntegerOption((opt) => opt.setName('level').setDescription('Target level (1-200).').setMinValue(1).setMaxValue(200).setRequired(true))
        .addRoleOption((opt) => opt.setName('role').setDescription('Role to grant.').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('reward-remove')
        .setDescription('[Admin] Remove a level reward role.')
        .addIntegerOption((opt) => opt.setName('level').setDescription('Level to unmap.').setMinValue(1).setMaxValue(200).setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('ignore-channel')
        .setDescription('[Admin] Exclude a channel from earning XP.')
        .addChannelOption((opt) => opt.setName('channel').setDescription('Text channel.').addChannelTypes(ChannelType.GuildText).setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('unignore-channel')
        .setDescription('[Admin] Re-enable XP earning in a channel.')
        .addChannelOption((opt) => opt.setName('channel').setDescription('Text channel.').addChannelTypes(ChannelType.GuildText).setRequired(true))
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();

    if (sub === 'rank') {
      const target = interaction.options.getUser('user') || interaction.user;
      const container = await buildUserLevelContainer(interaction.guildId, target);
      await interaction.reply(v2Payload({ container }));
      return;
    }

    if (sub === 'leaderboard') {
      const limit = interaction.options.getInteger('limit') || 10;
      const container = await buildLeaderboardContainer(interaction.guild, interaction.user.id, limit);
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

    if (sub === 'rewards') {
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
      });
      await interaction.reply(v2Payload({ container, ephemeral: true }));
      return;
    }

    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      await interaction.reply({ content: 'Kamu butuh izin **Manage Server** untuk subcommand ini.', flags: EPHEMERAL });
      return;
    }

    if (sub === 'reward-add') {
      const level = interaction.options.getInteger('level', true);
      const role = interaction.options.getRole('role', true);
      const botMember = interaction.guild.members.me;
      if (role.managed || role.id === interaction.guildId) {
        await interaction.reply({ content: 'Choose a regular assignable role.', flags: EPHEMERAL });
        return;
      }
      if (botMember && role.position >= botMember.roles.highest.position) {
        await interaction.reply({ content: `Cannot grant ${role} (above bot role).`, flags: EPHEMERAL });
        return;
      }
      await setLevelRole(interaction.guildId, level, role.id);
      await interaction.reply({ content: `Members reaching **Level ${level}** will receive ${role}.`, flags: EPHEMERAL });
      return;
    }

    if (sub === 'reward-remove') {
      const level = interaction.options.getInteger('level', true);
      const removed = await removeLevelRole(interaction.guildId, level);
      await interaction.reply({
        content: removed ? `Removed reward for **Level ${level}**.` : `No reward set for **Level ${level}**.`,
        flags: EPHEMERAL,
      });
      return;
    }

    if (sub === 'ignore-channel') {
      const channel = interaction.options.getChannel('channel', true);
      await addXpIgnoredChannel(interaction.guildId, channel.id);
      await interaction.reply({ content: `XP disabled in ${channel}.`, flags: EPHEMERAL });
      return;
    }

    const channel = interaction.options.getChannel('channel', true);
    await removeXpIgnoredChannel(interaction.guildId, channel.id);
    await interaction.reply({ content: `XP re-enabled in ${channel}.`, flags: EPHEMERAL });
  },
};
