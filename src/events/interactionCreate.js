'use strict';

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Events,
  PermissionFlagsBits,
} = require('discord.js');
const {
  closeTicketRecord,
  createMarriage,
  createTicket,
  getOpenTicketByUser,
  getTicket,
  isSelfRole,
  toggleGiveawayEntry,
  togglePollVote,
  toggleSuggestionVote,
} = require('../db/repository');
const { logModAction } = require('../features/auditLog');
const { buildSuggestionButtons, buildSuggestionContainer } = require('../features/suggestions');
const { buildGiveawayContainer, buildGiveawayRow } = require('../features/giveaway');
const { buildPollButtons, buildPollContainer } = require('../features/poll');
const { buildBotContainer, buildBotMenu } = require('../commands/bot');
const { buildHelpPayload } = require('../commands/help');
const { getCachedGuildSettings } = require('../social/cache');
const {
  buildChannelsContainer,
  buildEmojisContainer,
  buildRolesContainer,
} = require('../commands/server');
const {
  buildUserLevelContainer,
  buildUserMediaContainer,
  buildUserPermissionsContainer,
  buildUserProfileContainer,
  buildUserRolesContainer,
  buildUserWarningsContainer,
} = require('../commands/user');
const { buildLeaderboardContainer, buildLeaderboardMenu } = require('../commands/level');
const { handleGameButton, handleGameModal } = require('../interactions/games');
const { handleMusicButton, handleMusicModal, handleMusicSelect } = require('../interactions/music');
const { handleStaffOrderButton } = require('../features/staffCommands');
const { handleNukeButton } = require('../features/channelNuke');
const { COLORS, EPHEMERAL, V2_FLAG, buildContainer, v2Payload } = require('../ui/v2');

const pendingTicketOpens = new Set();

async function handleVerifyRole(interaction) {
  await interaction.deferReply({ flags: EPHEMERAL });
  const roleId = interaction.customId.slice('verify_role:'.length);
  const role = interaction.guild.roles.cache.get(roleId);
  if (!role || role.managed || role.id === interaction.guildId) {
    await interaction.editReply({ content: 'This verification role is no longer available.' });
    return;
  }
  const botMember = interaction.guild.members.me;
  if (botMember && role.position >= botMember.roles.highest.position) {
    await interaction.editReply({ content: `Bot cannot assign ${role} (above bot role).` });
    return;
  }
  const member = await interaction.guild.members.fetch(interaction.user.id);
  if (member.roles.cache.has(role.id)) {
    await interaction.editReply({ content: `You are already verified (${role}).` });
    return;
  }
  await member.roles.add(role, 'Verification panel button');
  await interaction.editReply({ content: `Verified — granted ${role}.` });
}

async function handleTicketOpen(interaction) {
  const lockKey = `${interaction.guildId}:${interaction.user.id}`;
  if (pendingTicketOpens.has(lockKey)) {
    await interaction.reply({ content: 'Creating your ticket, please wait...', flags: EPHEMERAL });
    return;
  }
  pendingTicketOpens.add(lockKey);

  try {
    await interaction.deferReply({ flags: EPHEMERAL });
    const existing = await getOpenTicketByUser(interaction.guildId, interaction.user.id);
    if (existing) {
      const ch = interaction.guild.channels.cache.get(existing.channel_id);
      if (ch) {
        await interaction.editReply({ content: `You already have an open ticket: ${ch}` });
        return;
      }
      await closeTicketRecord(existing.channel_id);
    }

    const botMember = interaction.guild.members.me;
    if (!botMember?.permissions.has(PermissionFlagsBits.ManageChannels)) {
      await interaction.editReply({ content: 'Bot is missing **Manage Channels** permission.' });
      return;
    }

    const settings = await getCachedGuildSettings(interaction.guildId).catch(() => null);
    const slug = interaction.user.username.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 14) || 'member';
    const configuredCategory = settings?.ticket_category_id
      ? interaction.guild.channels.cache.get(settings.ticket_category_id)
      : null;
    const parentId =
      configuredCategory?.type === ChannelType.GuildCategory
        ? configuredCategory.id
        : interaction.channel?.parentId || undefined;

    const supportRole = settings?.ticket_support_role_id
      ? interaction.guild.roles.cache.get(settings.ticket_support_role_id)
      : null;
    const staffRoleMap = new Map();
    if (supportRole && !supportRole.managed) {
      staffRoleMap.set(supportRole.id, supportRole);
    }
    for (const role of interaction.guild.roles.cache.values()) {
      if (role.permissions.has(PermissionFlagsBits.ModerateMembers) && !role.managed && !staffRoleMap.has(role.id)) {
        staffRoleMap.set(role.id, role);
      }
    }
    const staffRoleOverwrites = [...staffRoleMap.values()].map((r) => ({
      id: r.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
      ],
    }));

    const ticketChannel = await interaction.guild.channels.create({
      name: `ticket-${slug}`,
      type: ChannelType.GuildText,
      parent: parentId,
      permissionOverwrites: [
        { id: interaction.guildId, deny: [PermissionFlagsBits.ViewChannel] },
        {
          id: interaction.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.AttachFiles,
          ],
        },
        {
          id: interaction.client.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ManageChannels,
            PermissionFlagsBits.ReadMessageHistory,
          ],
        },
        ...staffRoleOverwrites.slice(0, 10),
      ],
    });

    await createTicket(ticketChannel.id, interaction.guildId, interaction.user.id);

    const container = buildContainer({
      color: COLORS.BRAND,
      header: '## Support Ticket',
      sections: [
        `Opened by ${interaction.user}. Explain your issue here and a staff member will respond shortly.`,
      ],
      footer: 'Click Close Ticket when resolved',
    });
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('ticket_close')
        .setLabel('Close Ticket')
        .setStyle(ButtonStyle.Danger)
    );
    await ticketChannel.send(v2Payload({ container, actionRows: [row] }));
    await interaction.editReply({ content: `Ticket created: ${ticketChannel}` });
  } finally {
    pendingTicketOpens.delete(lockKey);
  }
}

async function handleTicketClose(interaction) {
  const record = await getTicket(interaction.channelId);
  if (!record || record.status !== 'open') {
    await interaction.reply({ content: 'This channel is not an active ticket.', flags: EPHEMERAL });
    return;
  }
  const settings = await getCachedGuildSettings(interaction.guildId).catch(() => null);
  const supportRoleId = settings?.ticket_support_role_id || null;
  const hasSupportRole = Boolean(supportRoleId && interaction.member?.roles?.cache?.has(supportRoleId));
  const isOwner = record.owner_id === interaction.user.id;
  const isMod = Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.ModerateMembers)) || hasSupportRole;
  if (!isOwner && !isMod) {
    await interaction.reply({ content: 'Only the ticket owner or staff can close this ticket.', flags: EPHEMERAL });
    return;
  }

  await closeTicketRecord(interaction.channelId);
  await interaction.reply({ content: 'Closing ticket in 3 seconds...' });
  await logModAction(interaction.guild, {
    action: 'Ticket Closed',
    moderator: `${interaction.user} (\`${interaction.user.id}\`)`,
    target: `#${interaction.channel?.name || interaction.channelId}`,
    reason: `Opened by <@${record.owner_id}>`,
    color: COLORS.NEUTRAL,
  });
  const deleteTimer = setTimeout(() => {
    interaction.channel?.delete('Support ticket closed').catch(() => {});
  }, 3000);
  deleteTimer.unref?.();
}

async function handleRoleToggle(interaction) {
  await interaction.deferReply({ flags: EPHEMERAL });
  const roleId = interaction.customId.slice('role_toggle:'.length);
  const allowed = await isSelfRole(interaction.guildId, roleId);
  const role = interaction.guild.roles.cache.get(roleId);

  if (!allowed || !role || role.managed || role.id === interaction.guildId) {
    await interaction.editReply({ content: 'This self-role is no longer available.' });
    return;
  }

  const botMember = interaction.guild.members.me;
  if (botMember && role.position >= botMember.roles.highest.position) {
    await interaction.editReply({
      content: `Cannot manage ${role} because it is above my highest role.`,
    });
    return;
  }

  const member = await interaction.guild.members.fetch(interaction.user.id);
  if (member.roles.cache.has(role.id)) {
    await member.roles.remove(role, 'Self-role panel toggle');
    await interaction.editReply({ content: `Removed ${role}.` });
  } else {
    await member.roles.add(role, 'Self-role panel toggle');
    await interaction.editReply({ content: `Added ${role}.` });
  }
}

async function handlePollVote(interaction) {
  const [, optionStr] = interaction.customId.split(':');
  const optionIndex = Number.parseInt(optionStr, 10);
  if (!Number.isInteger(optionIndex) || optionIndex < 0) {
    await interaction.reply({ content: 'Invalid poll option.', flags: EPHEMERAL });
    return;
  }
  const updated = await togglePollVote(interaction.message.id, interaction.user.id, optionIndex);

  if (!updated) {
    await interaction.reply({ content: 'This poll is no longer active.', flags: EPHEMERAL });
    return;
  }

  await interaction.update({
    components: [
      buildPollContainer(updated),
      buildPollButtons(updated.options),
    ],
    flags: V2_FLAG,
    allowedMentions: { parse: [] },
  });
}

async function handleGiveawayJoin(interaction) {
  const result = await toggleGiveawayEntry(interaction.message.id, interaction.user.id);
  if (!result) {
    await interaction.reply({ content: 'This giveaway has already ended.', flags: EPHEMERAL });
    return;
  }

  await interaction.update({
    components: [
      buildGiveawayContainer(result.giveaway),
      buildGiveawayRow(false),
    ],
    flags: V2_FLAG,
  });

  await interaction.followUp({
    content: result.joined ? 'Entered the giveaway.' : 'Left the giveaway.',
    flags: EPHEMERAL,
  });
}

async function handleSelectMenu(interaction) {
  const id = interaction.customId;
  const value = interaction.values[0];

  if (await handleMusicSelect(interaction)) return;

  if (id === 'bot_inspect') {
    const view = value || 'about';
    const container = await buildBotContainer(interaction.client, interaction.guild, view);
    await interaction.update(
      v2Payload({
        container,
        actionRows: [buildBotMenu(view)],
      })
    );
    return;
  }

  if (id.startsWith('help_cat:') || id.startsWith('help_cmd:')) {
    const settings = await getCachedGuildSettings(interaction.guildId).catch(() => null);
    const prefix = settings?.command_prefix || 'n!';
    if (id.startsWith('help_cat:')) {
      const mode = id.slice('help_cat:'.length) === 'text' ? 'text' : 'slash';
      await interaction.update(
        buildHelpPayload(interaction.client, {
          mode,
          category: value || 'home',
          command: null,
          page: 0,
          memberPermissions: interaction.memberPermissions,
          prefix,
          ephemeral: false,
        })
      );
      return;
    }
    const category = id.slice('help_cmd:'.length) || 'home';
    await interaction.update(
      buildHelpPayload(interaction.client, {
        mode: 'slash',
        category,
        command: value || null,
        page: 0,
        memberPermissions: interaction.memberPermissions,
        prefix,
        ephemeral: false,
      })
    );
    return;
  }

  if (id === 'server_inspect') {
    const { guild } = interaction;
    let container;
    if (value === 'roles') container = buildRolesContainer(guild);
    else if (value === 'emojis') container = buildEmojisContainer(guild);
    else if (value === 'channels') container = buildChannelsContainer(guild);
    else {
      const iconUrl = guild.iconURL({ size: 1024 });
      container = buildContainer({
        color: COLORS.BRAND,
        header: `## ${guild.name} — Icon`,
        mediaUrl: iconUrl || undefined,
        sections: iconUrl ? [] : ['No server icon set.'],
      });
    }
    await interaction.reply(v2Payload({ container, ephemeral: true }));
    return;
  }

  if (id.startsWith('user_inspect:')) {
    const userId = id.slice('user_inspect:'.length);
    const target = await interaction.client.users.fetch(userId).catch(() => interaction.user);
    const viewerIsSelfOrMod =
      interaction.user.id === target.id ||
      Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.ModerateMembers));
    let container;
    if (value === 'level') container = await buildUserLevelContainer(interaction.guildId, target);
    else if (value === 'roles') container = await buildUserRolesContainer(interaction.guild, target);
    else if (value === 'permissions') container = await buildUserPermissionsContainer(interaction.guild, target);
    else if (value === 'warnings') container = await buildUserWarningsContainer(interaction.guildId, target, viewerIsSelfOrMod);
    else if (value === 'media') container = await buildUserMediaContainer(interaction.client, target);
    else container = await buildUserProfileContainer(interaction.guild, target);
    await interaction.reply(v2Payload({ container, ephemeral: true }));
    return;
  }

  if (id === 'self_role_pick') {
    await interaction.deferReply({ flags: EPHEMERAL });
    const roleId = value;
    const allowed = await isSelfRole(interaction.guildId, roleId);
    const role = interaction.guild.roles.cache.get(roleId);
    if (!allowed || !role || role.managed || role.id === interaction.guildId) {
      await interaction.editReply({ content: 'This role is not available.' });
      return;
    }
    const botMember = interaction.guild.members.me;
    if (botMember && role.position >= botMember.roles.highest.position) {
      await interaction.editReply({ content: `Cannot manage ${role} (above bot role).` });
      return;
    }
    const member = await interaction.guild.members.fetch(interaction.user.id);
    if (member.roles.cache.has(role.id)) {
      await member.roles.remove(role, 'Self-role dropdown toggle');
      await interaction.editReply({ content: `Removed ${role}.` });
    } else {
      await member.roles.add(role, 'Self-role dropdown toggle');
      await interaction.editReply({ content: `Added ${role}.` });
    }
    return;
  }

  if (id === 'lb_view') {
    if (value === 'self_rank') {
      const container = await buildUserLevelContainer(interaction.guildId, interaction.user);
      await interaction.reply(v2Payload({ container, ephemeral: true }));
      return;
    }
    const limitMap = { top_5: 5, top_10: 10, top_20: 20 };
    const limit = limitMap[value] || 10;
    const container = await buildLeaderboardContainer(interaction.guild, interaction.user.id, limit);
    await interaction.update({
      ...v2Payload({ container, actionRows: [buildLeaderboardMenu()] }),
      allowedMentions: { parse: [] },
    });
  }
}

module.exports = {
  name: Events.InteractionCreate,

  async execute(interaction) {
    if (interaction.isAutocomplete()) {
      const command = interaction.client.commands.get(interaction.commandName);
      if (command && typeof command.autocomplete === 'function') {
        await command.autocomplete(interaction).catch(() => {});
      }
      return;
    }

    if (interaction.isStringSelectMenu()) {
      if (!interaction.inGuild()) {
        await interaction
          .reply({ content: 'This interaction can only be used inside a server.', flags: EPHEMERAL })
          .catch(() => {});
        return;
      }
      await handleSelectMenu(interaction).catch((error) => {
        console.error(`[select:${interaction.customId}]`, error.message);
        const payload = { content: 'Something went wrong processing that menu.', flags: EPHEMERAL };
        if (interaction.deferred || interaction.replied) {
          interaction.followUp(payload).catch(() => {});
        } else {
          interaction.reply(payload).catch(() => {});
        }
      });
      return;
    }

    if (interaction.isModalSubmit()) {
      if (!interaction.inGuild()) {
        await interaction
          .reply({ content: 'This interaction can only be used inside a server.', flags: EPHEMERAL })
          .catch(() => {});
        return;
      }
      try {
        if (await handleMusicModal(interaction)) return;
        if (await handleGameModal(interaction)) return;
      } catch (error) {
        console.error(`[modal:${interaction.customId}]`, error.message);
        const payload = { content: 'Something went wrong submitting that form.', flags: EPHEMERAL };
        if (interaction.deferred || interaction.replied) {
          await interaction.followUp(payload).catch(() => {});
        } else {
          await interaction.reply(payload).catch(() => {});
        }
      }
      return;
    }

    if (interaction.isButton()) {
      if (!interaction.inGuild()) {
        await interaction
          .reply({ content: 'This interaction can only be used inside a server.', flags: EPHEMERAL })
          .catch(() => {});
        return;
      }
      const id = interaction.customId;
      try {
        if (await handleMusicButton(interaction)) return;
        if (await handleGameButton(interaction)) return;
        if (await handleStaffOrderButton(interaction)) return;
        if (await handleNukeButton(interaction)) return;
        if (id.startsWith('role_toggle:')) await handleRoleToggle(interaction);
        else if (id.startsWith('verify_role:')) await handleVerifyRole(interaction);
        else if (id === 'ticket_open') await handleTicketOpen(interaction);
        else if (id === 'ticket_close') await handleTicketClose(interaction);
        else if (id.startsWith('poll_vote:')) await handlePollVote(interaction);
        else if (id === 'giveaway_join') await handleGiveawayJoin(interaction);
        else if (id.startsWith('suggest_vote:')) {
          const [, sugIdStr, voteType] = id.split(':');
          const sugId = Number.parseInt(sugIdStr, 10);
          const updated = await toggleSuggestionVote(sugId, interaction.user.id, voteType);
          if (!updated) {
            await interaction.reply({ content: 'This suggestion is closed.', flags: EPHEMERAL });
          } else {
            await interaction.update({
              ...v2Payload({
                container: buildSuggestionContainer(updated),
                actionRows: [buildSuggestionButtons(updated.id, false)],
              }),
              allowedMentions: { parse: [] },
            });
          }
        } else if (id.startsWith('report_ack:') || id.startsWith('report_dismiss:')) {
          const isStaff =
            interaction.memberPermissions?.has(PermissionFlagsBits.ModerateMembers) ||
            interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild);
          if (!isStaff) {
            await interaction.reply({ content: 'Only staff can update reports.', flags: EPHEMERAL });
          } else {
            const isAck = id.startsWith('report_ack:');
            const targetId = id.split(':')[1] || 'unknown';
            const statusLabel = isAck ? 'Acknowledged' : 'Dismissed';
            const container = buildContainer({
              color: isAck ? COLORS.SUCCESS : COLORS.NEUTRAL,
              header: `## Member Report · ${statusLabel}`,
              sections: [
                `**Reported:** <@${targetId}> (\`${targetId}\`)\n**Handled by:** ${interaction.user} (\`${interaction.user.id}\`)`,
              ],
              footer: `Status: ${statusLabel}`,
            });
            await interaction.update({
              ...v2Payload({ container, actionRows: [] }),
              allowedMentions: { parse: [] },
            });
          }
        } else if (id.startsWith('marry_accept:') || id.startsWith('marry_decline:')) {
          const isAccept = id.startsWith('marry_accept:');
          const [, proposerId, targetId] = id.split(':');
          if (interaction.user.id !== targetId) {
            await interaction.reply({ content: 'Only the proposed member can respond.', flags: EPHEMERAL });
          } else if (!isAccept) {
            const container = buildContainer({
              color: COLORS.NEUTRAL,
              header: '## Proposal Declined',
              sections: [`<@${targetId}> declined <@${proposerId}>'s proposal.`],
            });
            await interaction.update({
              ...v2Payload({ container, actionRows: [] }),
              allowedMentions: { parse: [] },
            });
          } else {
            const res = await createMarriage(interaction.guildId, proposerId, targetId);
            if (!res.ok) {
              await interaction.reply({ content: res.error, flags: EPHEMERAL });
            } else {
              const container = buildContainer({
                color: COLORS.SUCCESS,
                header: '## Just Married',
                sections: [`Congratulations <@${proposerId}> & <@${targetId}>.`],
              });
              await interaction.update({
                ...v2Payload({ container, actionRows: [] }),
                allowedMentions: { parse: [] },
              });
            }
          }
        } else if (id.startsWith('help_mode:') || id.startsWith('help_page:')) {
          const settings = await getCachedGuildSettings(interaction.guildId).catch(() => null);
          const prefix = settings?.command_prefix || 'n!';
          const parts = id.split(':');
          const mode = parts[1] === 'text' ? 'text' : 'slash';
          const category = parts[2] || 'home';
          const command = parts[3] && parts[3] !== 'none' ? parts[3] : null;
          const page = id.startsWith('help_page:') ? Number.parseInt(parts[4], 10) || 0 : 0;
          await interaction.update(
            buildHelpPayload(interaction.client, {
              mode,
              category,
              command,
              page,
              memberPermissions: interaction.memberPermissions,
              prefix,
              ephemeral: false,
            })
          );
        }
      } catch (error) {
        console.error(`[button:${id}]`, error.message);
        const payload = { content: 'Something went wrong with that button.', flags: EPHEMERAL };
        if (interaction.deferred || interaction.replied) {
          await interaction.followUp(payload).catch(() => {});
        } else {
          await interaction.reply(payload).catch(() => {});
        }
      }
      return;
    }

    if (!interaction.isChatInputCommand()) return;

    if (!interaction.inGuild()) {
      await interaction
        .reply({ content: 'This command can only be used inside a server.', flags: EPHEMERAL })
        .catch(() => {});
      return;
    }

    const command = interaction.client.commands.get(interaction.commandName);
    if (!command) {
      await interaction.reply({ content: 'Unknown command.', flags: EPHEMERAL }).catch(() => {});
      return;
    }

    const receivedAgeMs = Date.now() - interaction.createdTimestamp;
    const execStartedAt = Date.now();
    try {
      await command.execute(interaction);
    } catch (error) {
      console.error(`[cmd:${interaction.commandName}] (receivedAge=${receivedAgeMs}ms, exec=${Date.now() - execStartedAt}ms)`, error);
      const payload = { content: 'Something went wrong while running that command.', flags: EPHEMERAL };
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp(payload).catch(() => {});
      } else {
        await interaction.reply(payload).catch(() => {});
      }
    }
  },
};
