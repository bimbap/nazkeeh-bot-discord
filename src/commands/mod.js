'use strict';

const {
  ChannelType,
  PermissionFlagsBits,
  SlashCommandBuilder,
  parseEmoji,
} = require('discord.js');
const { addWarning, clearWarnings, getWarnings } = require('../db/repository');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;

function requirePerm(interaction, flag, label) {
  if (!interaction.memberPermissions?.has(flag)) {
    return `You need **${label}** permission to use this subcommand.`;
  }
  return null;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('mod')
    .setDescription('Moderation & utility tools (warn, purge, timeout, kick, ban, emoji, embed).')
    .addSubcommand((sub) =>
      sub
        .setName('warn-add')
        .setDescription('Issue a warning to a member.')
        .addUserOption((opt) => opt.setName('target').setDescription('Member to warn.').setRequired(true))
        .addStringOption((opt) => opt.setName('reason').setDescription('Reason.').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('warn-list')
        .setDescription('View warnings for a member.')
        .addUserOption((opt) => opt.setName('target').setDescription('Member to inspect.').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('warn-clear')
        .setDescription('Clear all warnings for a member.')
        .addUserOption((opt) => opt.setName('target').setDescription('Member to clear.').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('purge')
        .setDescription('Bulk delete recent messages (<14 days old).')
        .addIntegerOption((opt) => opt.setName('amount').setDescription('Count (1-100).').setMinValue(1).setMaxValue(100).setRequired(true))
        .addUserOption((opt) => opt.setName('user').setDescription('Filter by user.'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('timeout')
        .setDescription('Temporarily mute a member.')
        .addUserOption((opt) => opt.setName('target').setDescription('Member.').setRequired(true))
        .addIntegerOption((opt) => opt.setName('minutes').setDescription('Duration (1-40320 min).').setMinValue(1).setMaxValue(40320).setRequired(true))
        .addStringOption((opt) => opt.setName('reason').setDescription('Reason.'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('kick')
        .setDescription('Kick a member from the server.')
        .addUserOption((opt) => opt.setName('target').setDescription('Member.').setRequired(true))
        .addStringOption((opt) => opt.setName('reason').setDescription('Reason.'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('ban')
        .setDescription('Ban a member from the server.')
        .addUserOption((opt) => opt.setName('target').setDescription('Member.').setRequired(true))
        .addStringOption((opt) => opt.setName('reason').setDescription('Reason.'))
        .addIntegerOption((opt) => opt.setName('delete_days').setDescription('Delete message history (0-7 days).').setMinValue(0).setMaxValue(7))
    )
    .addSubcommand((sub) =>
      sub
        .setName('addemoji')
        .setDescription('Copy a custom emoji from another server.')
        .addStringOption((opt) => opt.setName('emoji').setDescription('Custom emoji.').setRequired(true))
        .addStringOption((opt) => opt.setName('name').setDescription('Optional name.'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('embed')
        .setDescription('Send a clean Components V2 announcement card to a channel.')
        .addChannelOption((opt) => opt.setName('channel').setDescription('Target channel.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
        .addStringOption((opt) => opt.setName('title').setDescription('Card title.').setRequired(true))
        .addStringOption((opt) => opt.setName('description').setDescription('Card body text.').setRequired(true))
        .addStringOption((opt) => opt.setName('color').setDescription('Hex color (e.g. #5865F2).'))
        .addStringOption((opt) => opt.setName('footer').setDescription('Optional footer text.'))
        .addStringOption((opt) => opt.setName('image_url').setDescription('Optional image URL.'))
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();

    if (sub.startsWith('warn-') || sub === 'timeout') {
      const denied = requirePerm(interaction, PermissionFlagsBits.ModerateMembers, 'Moderate Members');
      if (denied) {
        await interaction.reply({ content: denied, flags: EPHEMERAL });
        return;
      }
    }

    if (sub === 'warn-add') {
      const target = interaction.options.getUser('target', true);
      const reason = interaction.options.getString('reason', true);
      const record = await addWarning(interaction.guildId, target.id, interaction.user.id, reason);
      const container = buildContainer({
        color: COLORS.DANGER,
        header: `## ⚠️ Warning Issued • Case #${record.id}`,
        sections: [
          `**Member:** ${target} (\`${target.id}\`)\n**Moderator:** ${interaction.user}`,
          `**Reason:**\n${record.reason}`,
        ],
        footer: 'Moderation • Warn',
      });
      await interaction.reply(v2Payload({ container }));
      return;
    }

    if (sub === 'warn-list') {
      const target = interaction.options.getUser('target', true);
      const warnings = await getWarnings(interaction.guildId, target.id);
      if (warnings.length === 0) {
        await interaction.reply({ content: `**${target.tag}** has no warnings on record.`, flags: EPHEMERAL });
        return;
      }
      const lines = warnings.map((w) => {
        const ts = Math.floor(new Date(w.created_at).getTime() / 1000);
        return `**#${w.id}** (<t:${ts}:R>) by <@${w.moderator_id}>\n> ${w.reason}`;
      });
      const container = buildContainer({
        color: COLORS.WARNING,
        header: `## ⚠️ Warnings — ${target.tag} (${warnings.length})`,
        sections: [lines.join('\n\n').slice(0, 3800)],
        footer: `User ID: ${target.id}`,
      });
      await interaction.reply(v2Payload({ container, ephemeral: true }));
      return;
    }

    if (sub === 'warn-clear') {
      const target = interaction.options.getUser('target', true);
      const removed = await clearWarnings(interaction.guildId, target.id);
      await interaction.reply({ content: `Cleared **${removed}** warning(s) for **${target.tag}**.`, flags: EPHEMERAL });
      return;
    }

    if (sub === 'purge') {
      const denied = requirePerm(interaction, PermissionFlagsBits.ManageMessages, 'Manage Messages');
      if (denied) {
        await interaction.reply({ content: denied, flags: EPHEMERAL });
        return;
      }
      const amount = interaction.options.getInteger('amount', true);
      const filterUser = interaction.options.getUser('user');
      await interaction.deferReply({ flags: EPHEMERAL });

      const fetched = await interaction.channel.messages.fetch({ limit: 100 });
      const cutoff = Date.now() - FOURTEEN_DAYS_MS;
      let candidates = fetched.filter((msg) => msg.createdTimestamp > cutoff);
      if (filterUser) candidates = candidates.filter((msg) => msg.author.id === filterUser.id);
      const toDelete = [...candidates.values()].slice(0, amount);
      if (toDelete.length === 0) {
        await interaction.editReply('No matching messages under 14 days old were found.');
        return;
      }
      const deleted = await interaction.channel.bulkDelete(toDelete, true);
      await interaction.editReply(`Deleted **${deleted.size}** message(s)${filterUser ? ` from **${filterUser.tag}**` : ''}.`);
      return;
    }

    if (sub === 'timeout') {
      const targetUser = interaction.options.getUser('target', true);
      const minutes = interaction.options.getInteger('minutes', true);
      const reason = interaction.options.getString('reason') || 'No reason provided.';
      const member = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
      if (!member || !member.moderatable) {
        await interaction.reply({ content: 'Cannot timeout this member (not found or higher role).', flags: EPHEMERAL });
        return;
      }
      await member.timeout(minutes * 60_000, reason);
      const container = buildContainer({
        color: COLORS.WARNING,
        header: '## 🔇 Member Timed Out',
        sections: [
          `**Member:** ${targetUser.tag} (\`${targetUser.id}\`)\n**Duration:** \`${minutes} min\`\n**Moderator:** ${interaction.user}`,
          `**Reason:**\n${reason}`,
        ],
        footer: 'Moderation • Timeout',
      });
      await interaction.reply(v2Payload({ container }));
      return;
    }

    if (sub === 'kick') {
      const denied = requirePerm(interaction, PermissionFlagsBits.KickMembers, 'Kick Members');
      if (denied) {
        await interaction.reply({ content: denied, flags: EPHEMERAL });
        return;
      }
      const targetUser = interaction.options.getUser('target', true);
      const reason = interaction.options.getString('reason') || 'No reason provided.';
      const member = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
      if (!member || !member.kickable) {
        await interaction.reply({ content: 'Cannot kick this member (not found or higher role).', flags: EPHEMERAL });
        return;
      }
      await member.kick(reason);
      const container = buildContainer({
        color: COLORS.WARNING,
        header: '## 👢 Member Kicked',
        sections: [`**Member:** ${targetUser.tag} (\`${targetUser.id}\`)\n**Moderator:** ${interaction.user}`, `**Reason:**\n${reason}`],
        footer: 'Moderation • Kick',
      });
      await interaction.reply(v2Payload({ container }));
      return;
    }

    if (sub === 'ban') {
      const denied = requirePerm(interaction, PermissionFlagsBits.BanMembers, 'Ban Members');
      if (denied) {
        await interaction.reply({ content: denied, flags: EPHEMERAL });
        return;
      }
      const targetUser = interaction.options.getUser('target', true);
      const reason = interaction.options.getString('reason') || 'No reason provided.';
      const deleteDays = interaction.options.getInteger('delete_days') || 0;
      const member = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
      if (member && !member.bannable) {
        await interaction.reply({ content: 'Cannot ban this member (higher role or missing perms).', flags: EPHEMERAL });
        return;
      }
      await interaction.guild.members.ban(targetUser.id, { reason, deleteMessageSeconds: deleteDays * 86400 });
      const container = buildContainer({
        color: COLORS.DANGER,
        header: '## 🔨 Member Banned',
        sections: [`**Member:** ${targetUser.tag} (\`${targetUser.id}\`)\n**Moderator:** ${interaction.user} • **History Purged:** \`${deleteDays}d\``, `**Reason:**\n${reason}`],
        footer: 'Moderation • Ban',
      });
      await interaction.reply(v2Payload({ container }));
      return;
    }

    if (sub === 'addemoji') {
      const denied = requirePerm(interaction, PermissionFlagsBits.ManageGuildExpressions, 'Manage Expressions');
      if (denied) {
        await interaction.reply({ content: denied, flags: EPHEMERAL });
        return;
      }
      const rawEmoji = interaction.options.getString('emoji', true);
      const customName = interaction.options.getString('name');
      const parsed = parseEmoji(rawEmoji);
      if (!parsed || !parsed.id) {
        await interaction.reply({ content: 'Provide a valid custom Discord emoji.', flags: EPHEMERAL });
        return;
      }
      const url = `https://cdn.discordapp.com/emojis/${parsed.id}.${parsed.animated ? 'gif' : 'png'}`;
      const name = (customName || parsed.name || 'emoji').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 32);
      const created = await interaction.guild.emojis.create({ attachment: url, name });
      await interaction.reply({ content: `Added emoji ${created} (\`:${created.name}:\`).` });
      return;
    }

    const denied = requirePerm(interaction, PermissionFlagsBits.ManageMessages, 'Manage Messages');
    if (denied) {
      await interaction.reply({ content: denied, flags: EPHEMERAL });
      return;
    }
    const channel = interaction.options.getChannel('channel', true);
    const title = interaction.options.getString('title', true);
    const description = interaction.options.getString('description', true);
    const rawColor = interaction.options.getString('color') || '#5865F2';
    const footer = interaction.options.getString('footer') || undefined;
    const imageUrl = interaction.options.getString('image_url') || undefined;
    const colorInt = /^#?[0-9a-fA-F]{6}$/.test(rawColor)
      ? Number.parseInt(rawColor.replace('#', ''), 16)
      : COLORS.BRAND;

    const container = buildContainer({
      color: colorInt,
      header: `## ${title.slice(0, 200)}`,
      sections: [description.slice(0, 3800)],
      mediaUrl: imageUrl,
      footer,
    });
    await channel.send(v2Payload({ container }));
    await interaction.reply({ content: `Card sent to ${channel}.`, flags: EPHEMERAL });
  },
};
