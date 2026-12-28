'use strict';

const { Events, PermissionFlagsBits } = require('discord.js');
const { toggleGiveawayEntry, togglePollVote } = require('../db/repository');
const { buildGiveawayContainer, buildGiveawayRow } = require('../features/giveaway');
const { buildPollButtons, buildPollContainer } = require('../features/poll');
const { buildBotContainer, buildBotMenu } = require('../commands/bot');
const { buildHelpContainer, buildHelpMenu } = require('../commands/help');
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
const { setLoop, setVolume, shuffle, skip, stop, togglePause } = require('../music/manager');
const { COLORS, EPHEMERAL, V2_FLAG, buildContainer, v2Payload } = require('../ui/v2');

async function handleRoleToggle(interaction) {
  const roleId = interaction.customId.slice('role_toggle:'.length);
  const role = interaction.guild.roles.cache.get(roleId);

  if (!role || role.managed || role.id === interaction.guildId) {
    await interaction.reply({ content: 'This role is no longer available.', flags: EPHEMERAL });
    return;
  }

  const botMember = interaction.guild.members.me;
  if (botMember && role.position >= botMember.roles.highest.position) {
    await interaction.reply({
      content: `Cannot manage ${role} (above or equal to bot highest role).`,
      flags: EPHEMERAL,
    });
    return;
  }

  const member = await interaction.guild.members.fetch(interaction.user.id);
  if (member.roles.cache.has(role.id)) {
    await member.roles.remove(role, 'Self-assign role panel toggle');
    await interaction.reply({ content: `Removed role ${role}.`, flags: EPHEMERAL });
    return;
  }
  await member.roles.add(role, 'Self-assign role panel toggle');
  await interaction.reply({ content: `Added role ${role}.`, flags: EPHEMERAL });
}

async function handlePollVote(interaction) {
  const optionIndex = Number.parseInt(interaction.customId.slice('poll_vote:'.length), 10);
  if (!Number.isInteger(optionIndex) || optionIndex < 0) {
    await interaction.reply({ content: 'Invalid poll option.', flags: EPHEMERAL });
    return;
  }

  const updated = await togglePollVote(interaction.message.id, interaction.user.id, optionIndex);
  if (!updated) {
    await interaction.reply({ content: 'This poll is no longer available.', flags: EPHEMERAL });
    return;
  }

  await interaction.update({
    components: [buildPollContainer(updated), buildPollButtons(updated.options)],
    flags: V2_FLAG,
  });
}

async function handleGiveawayJoin(interaction) {
  const result = await toggleGiveawayEntry(interaction.message.id, interaction.user.id);
  if (!result) {
    await interaction.reply({ content: 'This giveaway has already ended.', flags: EPHEMERAL });
    return;
  }

  await interaction.message
    .edit({
      components: [buildGiveawayContainer(result.giveaway), buildGiveawayRow(false)],
      flags: V2_FLAG,
    })
    .catch(() => {});

  await interaction.reply({
    content: result.joined
      ? '🎉 Kamu berhasil ikutan giveaway ini! Semoga beruntung!'
      : 'Kamu sudah keluar dari giveaway ini.',
    flags: EPHEMERAL,
  });
}

function canControlMusic(interaction) {
  const botVoiceId = interaction.guild.members.me?.voice?.channelId;
  if (!botVoiceId) return true;
  if (interaction.member?.voice?.channelId === botVoiceId) return true;
  if (
    interaction.memberPermissions?.has(PermissionFlagsBits.ModerateMembers) ||
    interaction.memberPermissions?.has(PermissionFlagsBits.MoveMembers)
  ) {
    return true;
  }
  return false;
}

async function handleMusicButton(interaction) {
  if (!canControlMusic(interaction)) {
    await interaction.reply({
      content: 'Join the same voice channel as the bot to control playback.',
      flags: EPHEMERAL,
    });
    return;
  }

  const id = interaction.customId;
  if (id === 'music_pause') {
    const state = togglePause(interaction.guildId);
    await interaction.reply({
      content: state === 'paused' ? '⏸️ Playback paused.' : state === 'resumed' ? '▶️ Playback resumed.' : 'Nothing is currently playing.',
      flags: EPHEMERAL,
    });
    return;
  }
  if (id === 'music_skip') {
    const skipped = skip(interaction.guildId);
    await interaction.reply({
      content: skipped ? `⏭️ Skipped **${skipped.title}**.` : 'Nothing is currently playing.',
      flags: skipped ? undefined : EPHEMERAL,
    });
    return;
  }
  if (id === 'music_shuffle') {
    const count = shuffle(interaction.guildId);
    await interaction.reply({
      content:
        count === null
          ? 'No active music queue.'
          : count === 0
            ? 'Add at least 2 upcoming tracks before shuffling.'
            : `🔀 Shuffled **${count}** upcoming track(s).`,
      flags: EPHEMERAL,
    });
    return;
  }
  if (id === 'music_stop') {
    const stopped = stop(interaction.guildId);
    await interaction.reply({
      content: stopped ? '⏹️ Playback stopped and disconnected.' : 'Bot is not in a voice channel.',
      flags: stopped ? undefined : EPHEMERAL,
    });
  }
}

async function handleSelectMenu(interaction) {
  const id = interaction.customId;
  const value = interaction.values[0];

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

  if (id === 'help_category') {
    const settings = await getCachedGuildSettings(interaction.guildId).catch(() => null);
    const prefix = settings?.command_prefix || 'n!';
    await interaction.update(
      v2Payload({
        container: buildHelpContainer(interaction.client, value || 'overview', {
          memberPermissions: interaction.memberPermissions,
          prefix,
        }),
        actionRows: [buildHelpMenu(value || 'overview', interaction.memberPermissions)],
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
        header: `## 🖼️ ${guild.name} — Server Icon`,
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

  if (id === 'music_quick') {
    if (!canControlMusic(interaction)) {
      await interaction.reply({
        content: 'Join the same voice channel as the bot to control playback.',
        flags: EPHEMERAL,
      });
      return;
    }
    if (value.startsWith('vol_')) {
      const vol = Number.parseInt(value.slice(4), 10);
      const updated = setVolume(interaction.guildId, vol);
      await interaction.reply({
        content: updated === null ? 'No active music session.' : `🔊 Volume set to **${updated}%**.`,
        flags: EPHEMERAL,
      });
      return;
    }
    if (value.startsWith('loop_')) {
      const mode = value.slice(5);
      const updated = setLoop(interaction.guildId, mode);
      await interaction.reply({
        content: updated === null ? 'No active music session.' : `🔁 Loop mode set to **${updated.toUpperCase()}**.`,
        flags: EPHEMERAL,
      });
    }
    return;
  }

  if (id === 'lb_view') {
    if (value === 'self_rank') {
      const container = await buildUserLevelContainer(interaction.guildId, interaction.user);
      await interaction.reply(v2Payload({ container, ephemeral: true }));
      return;
    }
    const limit = Number.parseInt(value.slice(4), 10) || 10;
    const container = await buildLeaderboardContainer(interaction.guild, interaction.user.id, limit);
    await interaction.update(v2Payload({ container, actionRows: [buildLeaderboardMenu()] }));
  }
}

module.exports = {
  name: Events.InteractionCreate,

  async execute(interaction) {
    if (interaction.isStringSelectMenu()) {
      await handleSelectMenu(interaction).catch((error) => {
        console.error(`[select:${interaction.customId}]`, error.message);
        interaction
          .reply({ content: 'Something went wrong processing that menu.', flags: EPHEMERAL })
          .catch(() => {});
      });
      return;
    }

    if (interaction.isButton()) {
      const id = interaction.customId;
      try {
        if (id.startsWith('music_')) await handleMusicButton(interaction);
        else if (id.startsWith('role_toggle:')) await handleRoleToggle(interaction);
        else if (id.startsWith('poll_vote:')) await handlePollVote(interaction);
        else if (id === 'giveaway_join') await handleGiveawayJoin(interaction);
      } catch (error) {
        console.error(`[button:${id}]`, error.message);
        await interaction
          .reply({ content: 'Something went wrong with that button.', flags: EPHEMERAL })
          .catch(() => {});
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

    try {
      await command.execute(interaction);
    } catch (error) {
      console.error(`[cmd:${interaction.commandName}]`, error);
      const payload = { content: 'Something went wrong while running that command.', flags: EPHEMERAL };
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp(payload).catch(() => {});
      } else {
        await interaction.reply(payload).catch(() => {});
      }
    }
  },
};
