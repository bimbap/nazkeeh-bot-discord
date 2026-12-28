'use strict';

const {
  ActionRowBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
} = require('discord.js');
const { getCachedGuildSettings } = require('../social/cache');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

const GROUPS = [
  { key: 'bot', emoji: '🤖', label: 'About Bot', summary: '`/bot [menu]` — About, Stats, Features, Changelog', requiredPerm: null },
  { key: 'server', emoji: '🏠', label: 'Server & Status', summary: '`/server [menu]` — Info, Status, Icon, Roles, Emojis', requiredPerm: null },
  { key: 'user', emoji: '👤', label: 'Member & Profile', summary: '`/myinfo [menu]` & `/user [menu]` — Info, Rank, Roles, Perms, Warnings, Media', requiredPerm: null },
  { key: 'music', emoji: '🎧', label: 'Music Player', summary: '`/music [action]` — Play, Pause, Skip, Stop, Volume, Queue, Loop, Shuffle, Remove', requiredPerm: null },
  { key: 'level', emoji: '🏆', label: 'Leveling & XP', summary: '`/level [menu]` — Rank, Leaderboard, Daily, Rewards', requiredPerm: null },
  { key: 'poll', emoji: '📊', label: 'Polls', summary: '`/poll` — Interactive button polls (2–4 options)', requiredPerm: null },
  { key: 'fun', emoji: '🎮', label: 'Fun & AFK', summary: '`/fun [menu]` — AFK, Gun meme', requiredPerm: null },
  { key: 'mod', emoji: '🛡️', label: 'Moderation', summary: '`/mod` — Warn, Purge, Timeout, Kick, Ban, Announce, Broadcast, Lock, Role, Nick', requiredPerm: PermissionFlagsBits.ModerateMembers },
  { key: 'setup', emoji: '⚙️', label: 'Server Setup', summary: '`/setup` — Prefix, Welcome, Audit Log, Auto-role, Temp VC, XP Rewards, Role Panel', requiredPerm: PermissionFlagsBits.ManageGuild },
  { key: 'chatter', emoji: '💬', label: 'Chatter & Persona', summary: '`/chatter` — Toggle, Ambient, Custom Triggers', requiredPerm: PermissionFlagsBits.ManageGuild },
  { key: 'giveaway', emoji: '🎉', label: 'Giveaways', summary: '`/giveaway` — Start, End, Reroll', requiredPerm: PermissionFlagsBits.ManageGuild },
];

function getVisibleGroups(memberPermissions) {
  return GROUPS.filter(
    (g) => !g.requiredPerm || Boolean(memberPermissions?.has(g.requiredPerm))
  );
}

function buildHelpContainer(client, selected = 'overview', { memberPermissions = null, prefix = 'n!' } = {}) {
  const visibleGroups = getVisibleGroups(memberPermissions);
  const allowedKeys = new Set(visibleGroups.map((g) => g.key));
  const safeSelected = selected !== 'overview' && allowedKeys.has(selected) ? selected : 'overview';

  if (safeSelected !== 'overview') {
    const cmd = client.commands.get(safeSelected);
    const meta = visibleGroups.find((g) => g.key === safeSelected);
    if (cmd) {
      const json = cmd.data.toJSON();
      const opts = json.options || [];
      const subs = opts
        .filter((o) => o.type === 1)
        .map((o) => `\`/${json.name} ${o.name}\` — ${o.description}`);
      const choiceOpt = opts.find((o) => o.type === 3 && Array.isArray(o.choices) && o.choices.length > 0);
      const choiceLines = choiceOpt
        ? choiceOpt.choices.map((c) => `\`/${json.name} ${choiceOpt.name}:${c.value}\` — ${c.name}`)
        : [];
      const body = subs.length > 0
        ? subs.join('\n')
        : choiceLines.length > 0
          ? choiceLines.join('\n')
          : `\`/${json.name}\` — ${json.description}`;
      return buildContainer({
        color: COLORS.BRAND,
        header: `## ${meta ? meta.emoji : '📌'} /${json.name} — ${meta ? meta.label : json.description}`,
        sections: [body.slice(0, 3800)],
        footer: `Prefix: ${prefix} • Pick another category from the dropdown below`,
      });
    }
  }

  const lines = visibleGroups.map((g) => `${g.emoji} **${g.label}**\n> ${g.summary}`);
  return buildContainer({
    color: COLORS.BRAND,
    header: `## 🛡️ Nazkeeh Guard — Command Center\nClean categorized commands powered by **Components V2**.`,
    thumbnailUrl: client.user?.displayAvatarURL({ size: 256 }),
    sections: [
      lines.join('\n'),
      `**Prefix:** \`${prefix}\` (e.g. \`${prefix}help\`, \`${prefix}play\`, \`${prefix}rank\`)\n**Quick Start:** \`/myinfo\` • \`/server info\` • \`/music play\` • \`/level daily\` • \`/poll\``,
    ],
    footer: `${visibleGroups.length} visible command group(s) • Bilingual ID/EN context persona`,
  });
}

function buildHelpMenu(active = 'overview', memberPermissions = null) {
  const visibleGroups = getVisibleGroups(memberPermissions);
  const allowedKeys = new Set(visibleGroups.map((g) => g.key));
  const safeActive = active !== 'overview' && allowedKeys.has(active) ? active : 'overview';

  const select = new StringSelectMenuBuilder()
    .setCustomId('help_category')
    .setPlaceholder('Browse command category...')
    .addOptions([
      { label: 'Overview', value: 'overview', emoji: '🏠', default: safeActive === 'overview' },
      ...visibleGroups.map((g) => ({
        label: g.label,
        value: g.key,
        emoji: g.emoji,
        default: safeActive === g.key,
      })),
    ]);
  return new ActionRowBuilder().addComponents(select);
}

module.exports = {
  GROUPS,
  getVisibleGroups,
  buildHelpContainer,
  buildHelpMenu,
  data: new SlashCommandBuilder()
    .setName('help')
    .setDescription('Interactive command center tailored to your permissions.'),

  async execute(interaction) {
    const settings = await getCachedGuildSettings(interaction.guildId).catch(() => null);
    const prefix = settings?.command_prefix || 'n!';
    await interaction.reply(
      v2Payload({
        container: buildHelpContainer(interaction.client, 'overview', {
          memberPermissions: interaction.memberPermissions,
          prefix,
        }),
        actionRows: [buildHelpMenu('overview', interaction.memberPermissions)],
        ephemeral: true,
      })
    );
  },
};
