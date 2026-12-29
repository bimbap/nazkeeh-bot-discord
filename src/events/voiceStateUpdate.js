'use strict';

const { ChannelType, Events, PermissionFlagsBits } = require('discord.js');
const {
  deleteTempVcRecord,
  getTempVc,
  registerTempVc,
} = require('../db/repository');
const { logVoiceEvent } = require('../features/auditLog');
const { handleVoiceStateUpdate } = require('../music/manager');
const { handleTtsVoiceStateUpdate } = require('../features/tts');
const { getCachedGuildSettings } = require('../social/cache');

async function handleTempVc(oldState, newState) {
  const guild = newState.guild || oldState.guild;
  if (!guild) return;

  // Cleanup empty temporary voice channel when someone leaves
  if (oldState.channelId && oldState.channelId !== newState.channelId) {
    const record = await getTempVc(oldState.channelId);
    if (record) {
      const oldChannel = guild.channels.cache.get(oldState.channelId);
      const humans = oldChannel
        ? oldChannel.members.filter((m) => !m.user.bot).size
        : 0;
      if (oldChannel && humans === 0) {
        await oldChannel.delete('Empty temporary voice channel').catch(() => {});
        await deleteTempVcRecord(oldState.channelId);
      }
    }
  }

  // Create personal temporary voice channel when joining the trigger VC
  if (
    newState.channelId &&
    newState.channelId !== oldState.channelId &&
    !newState.member?.user?.bot
  ) {
    const settings = await getCachedGuildSettings(guild.id);
    if (!settings?.temp_vc_channel_id || newState.channelId !== settings.temp_vc_channel_id) {
      return;
    }

    const parentId = settings.temp_vc_category_id || newState.channel?.parentId || undefined;
    const roomName = `🔊 Room ${newState.member.displayName}`.slice(0, 95);

    const created = await guild.channels.create({
      name: roomName,
      type: ChannelType.GuildVoice,
      parent: parentId,
      permissionOverwrites: [
        {
          id: newState.member.id,
          allow: [PermissionFlagsBits.ManageChannels, PermissionFlagsBits.MoveMembers],
        },
      ],
    });

    await registerTempVc(created.id, guild.id, newState.member.id);
    await newState.member.voice.setChannel(created).catch(async () => {
      await created.delete('Owner disconnected before move').catch(() => {});
      await deleteTempVcRecord(created.id);
    });
  }
}

module.exports = {
  name: Events.VoiceStateUpdate,

  async execute(oldState, newState) {
    handleVoiceStateUpdate(oldState, newState);
    handleTtsVoiceStateUpdate(oldState, newState);
    void logVoiceEvent(oldState, newState);
    try {
      await handleTempVc(oldState, newState);
    } catch (error) {
      console.error('[tempvc]', error.message);
    }
  },
};
