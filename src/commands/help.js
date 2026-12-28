'use strict';

const {
  ActionRowBuilder,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
} = require('discord.js');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

const GROUPS = [
  { key: 'server', emoji: '🏠', label: 'Server & Status', summary: '`/server info`, `status`, `icon`, `roles`, `emojis`' },
  { key: 'user', emoji: '👤', label: 'Member & Profile', summary: '`/myinfo`, `/user info`, `avatar`, `banner`' },
  { key: 'music', emoji: '🎧', label: 'Music Player', summary: '`/music play`, `pause`, `skip`, `stop`, `volume`, `queue`, `nowplaying`, `loop`, `shuffle`, `remove`' },
  { key: 'level', emoji: '🏆', label: 'Leveling & XP', summary: '`/level rank`, `leaderboard`, `daily`, `rewards`, `reward-add`, `reward-remove`, `ignore-channel`, `unignore-channel`' },
  { key: 'mod', emoji: '🛡️', label: 'Moderation', summary: '`/mod warn-add`, `warn-list`, `warn-clear`, `purge`, `timeout`, `kick`, `ban`, `addemoji`, `embed`' },
  { key: 'setup', emoji: '⚙️', label: 'Server Setup', summary: '`/setup welcome-*`, `auditlog-*`, `autorole-*`, `tempvc-*`, `rolepanel`' },
  { key: 'chatter', emoji: '💬', label: 'Chatter & Persona', summary: '`/chatter toggle`, `ambient-toggle`, `add`, `remove`, `list`' },
  { key: 'event', emoji: '🎉', label: 'Events', summary: '`/event poll`, `giveaway-start`, `giveaway-end`, `giveaway-reroll`' },
  { key: 'fun', emoji: '🎮', label: 'Fun & AFK', summary: '`/fun afk`, `gun`' },
];

function buildHelpContainer(client, selected = 'overview') {
  if (selected !== 'overview') {
    const cmd = client.commands.get(selected);
    const meta = GROUPS.find((g) => g.key === selected);
    if (cmd) {
      const json = cmd.data.toJSON();
      const subs = (json.options || [])
        .filter((o) => o.type === 1)
        .map((o) => `\`/${json.name} ${o.name}\` — ${o.description}`);
      const body = subs.length > 0 ? subs.join('\n') : `\`/${json.name}\` — ${json.description}`;
      return buildContainer({
        color: COLORS.BRAND,
        header: `## ${meta ? meta.emoji : '📌'} /${json.name} — ${meta ? meta.label : json.description}`,
        sections: [body.slice(0, 3800)],
        footer: 'Pick another category from the dropdown below',
      });
    }
  }

  const lines = GROUPS.map((g) => `${g.emoji} **${g.label}**\n> ${g.summary}`);
  return buildContainer({
    color: COLORS.BRAND,
    header: `## 🛡️ Nazkeeh Guard — Command Center\nClean categorized commands powered by **Components V2**.`,
    thumbnailUrl: client.user?.displayAvatarURL({ size: 256 }),
    sections: [
      lines.join('\n'),
      '**Quick Start:** `/myinfo` • `/server info` • `/music play` • `/level daily` • `@Nazkeeh Guard`',
    ],
    footer: `${client.commands.size} command groups • Bilingual ID/EN context persona`,
  });
}

function buildHelpMenu(active = 'overview') {
  const select = new StringSelectMenuBuilder()
    .setCustomId('help_category')
    .setPlaceholder('Browse command category...')
    .addOptions([
      { label: 'Overview', value: 'overview', emoji: '🏠', default: active === 'overview' },
      ...GROUPS.map((g) => ({
        label: g.label,
        value: g.key,
        emoji: g.emoji,
        default: active === g.key,
      })),
    ]);
  return new ActionRowBuilder().addComponents(select);
}

module.exports = {
  buildHelpContainer,
  buildHelpMenu,
  data: new SlashCommandBuilder()
    .setName('help')
    .setDescription('Interactive command center grouped by category.'),

  async execute(interaction) {
    await interaction.reply(
      v2Payload({
        container: buildHelpContainer(interaction.client, 'overview'),
        actionRows: [buildHelpMenu('overview')],
        ephemeral: true,
      })
    );
  },
};
