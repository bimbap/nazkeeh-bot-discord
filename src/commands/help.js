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
  { key: 'bot', label: 'Bot', summary: '`/bot [menu]` — About, Stats, Features, Changelog', requiredPerm: null },
  { key: 'server', label: 'Server', summary: '`/server [menu]` — Info, Status, Icon, Roles, Emojis', requiredPerm: null },
  { key: 'user', label: 'Profile', summary: '`/myinfo [menu]` · `/user [menu]`', requiredPerm: null },
  { key: 'music', label: 'Music', summary: '`/music [action]` — Play, Queue, Volume, Loop', requiredPerm: null },
  { key: 'level', label: 'Leveling', summary: '`/level [menu]` — Rank, Leaderboard, Daily, Rewards', requiredPerm: null },
  { key: 'poll', label: 'Polls', summary: '`/poll` — Button polls (2–4 options)', requiredPerm: null },
  { key: 'fun', label: 'Fun', summary: '`/fun [menu]` — AFK, Gun', requiredPerm: null },
  { key: 'mod', label: 'Moderation', summary: '`/mod` — Warn, Purge, Timeout, Kick, Ban, Announce, Lock', requiredPerm: PermissionFlagsBits.ModerateMembers },
  { key: 'setup', label: 'Setup', summary: '`/setup` — Prefix, Welcome, Audit, Auto-role, Temp VC', requiredPerm: PermissionFlagsBits.ManageGuild },
  { key: 'chatter', label: 'Chatter', summary: '`/chatter` — Toggles & custom triggers', requiredPerm: PermissionFlagsBits.ManageGuild },
  { key: 'giveaway', label: 'Giveaways', summary: '`/giveaway` — Start, End, Reroll', requiredPerm: PermissionFlagsBits.ManageGuild },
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
        header: `## /${json.name} — ${meta ? meta.label : json.description}`,
        sections: [body.slice(0, 3800)],
        footer: `Prefix: ${prefix}`,
      });
    }
  }

  const lines = visibleGroups.map((g) => `**${g.label}** — ${g.summary}`);
  return buildContainer({
    color: COLORS.BRAND,
    header: '## Commands',
    thumbnailUrl: client.user?.displayAvatarURL({ size: 256 }),
    sections: [
      lines.join('\n'),
      `**Prefix** \`${prefix}\` (e.g. \`${prefix}help\`, \`${prefix}play\`, \`${prefix}rank\`)`,
    ],
    footer: `${visibleGroups.length} group(s) visible`,
  });
}

function buildHelpMenu(active = 'overview', memberPermissions = null) {
  const visibleGroups = getVisibleGroups(memberPermissions);
  const allowedKeys = new Set(visibleGroups.map((g) => g.key));
  const safeActive = active !== 'overview' && allowedKeys.has(active) ? active : 'overview';

  const select = new StringSelectMenuBuilder()
    .setCustomId('help_category')
    .setPlaceholder('Browse category')
    .addOptions([
      { label: 'Overview', value: 'overview', default: safeActive === 'overview' },
      ...visibleGroups.map((g) => ({
        label: g.label,
        value: g.key,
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
    .setDescription('Command list filtered to your permissions.'),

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
