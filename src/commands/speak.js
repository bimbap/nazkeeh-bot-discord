'use strict';

const { ChannelType, PermissionFlagsBits, SlashCommandBuilder } = require('discord.js');
const { joinVoice } = require('../music/manager');
const {
  MAX_TTS_CHARS,
  TTS_VOICES,
  TTS_VOICE_CHOICES,
  getTtsSession,
  resetTtsToAutoVc,
  setTtsTempChannel,
  setTtsVoice,
  speakInVoice,
  stopTtsSession,
  unbindTtsTempChannel,
} = require('../features/tts');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

function canControlTts(interaction) {
  const perms = interaction.memberPermissions;
  if (perms?.has(PermissionFlagsBits.ManageGuild) || perms?.has(PermissionFlagsBits.ModerateMembers)) {
    return { ok: true, botVoiceId: null };
  }
  const botVoiceId = interaction.guild?.members?.me?.voice?.channelId || null;
  if (!botVoiceId) return { ok: true, botVoiceId: null };
  const callerVoiceId = interaction.member?.voice?.channelId || null;
  return { ok: callerVoiceId === botVoiceId, botVoiceId };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('speak')
    .setDescription('Neural text-to-speech in voice (default Indonesian male voice).')
    .addSubcommand((sub) =>
      sub
        .setName('join')
        .setDescription('Join a voice channel so auto-TTS is ready in VC chat.')
        .addChannelOption((opt) =>
          opt
            .setName('channel')
            .setDescription('Voice channel to join (default: your current VC).')
            .addChannelTypes(ChannelType.GuildVoice)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('say')
        .setDescription('Speak text in your current voice channel.')
        .addStringOption((opt) =>
          opt
            .setName('text')
            .setDescription(`Text to read aloud (max ${MAX_TTS_CHARS} chars).`)
            .setMaxLength(MAX_TTS_CHARS)
            .setRequired(true)
        )
        .addStringOption((opt) =>
          opt
            .setName('voice')
            .setDescription('Optional voice override.')
            .addChoices(...TTS_VOICE_CHOICES)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('voice')
        .setDescription('Set the active TTS voice for this server (default: Indonesian Male).')
        .addStringOption((opt) =>
          opt
            .setName('voice')
            .setDescription('Choose a neural voice.')
            .setRequired(true)
            .addChoices(...TTS_VOICE_CHOICES)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('channel')
        .setDescription('Move auto-TTS to a voice or text channel (no unbind needed; clears on leave).')
        .addChannelOption((opt) =>
          opt
            .setName('channel')
            .setDescription('Target voice or text channel (default: current channel).')
            .addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildText)
        )
    )
    .addSubcommand((sub) =>
      sub.setName('auto').setDescription('Switch auto-TTS back to follow the active voice channel text chat.')
    )
    .addSubcommand((sub) =>
      sub.setName('unbind').setDescription('Unbind the temporary auto-TTS channel.')
    )
    .addSubcommand((sub) =>
      sub.setName('stop').setDescription('Stop TTS, clear queue, unbind channel, and leave voice.')
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guildId;

    if (sub === 'join') {
      const targetVc = interaction.options.getChannel('channel') || interaction.member?.voice?.channel;
      if (!targetVc) {
        await interaction.reply({
          content: 'Join a voice channel first or pick one in the `channel` option.',
          flags: EPHEMERAL,
        });
        return;
      }
      const ctrl = canControlTts(interaction);
      if (!ctrl.ok && ctrl.botVoiceId !== targetVc.id) {
        await interaction.reply({
          content: `Bot is currently active in <#${ctrl.botVoiceId}>. Join that voice channel or ask staff to move it.`,
          flags: EPHEMERAL,
        });
        return;
      }
      await interaction.deferReply({ flags: EPHEMERAL });
      const res = await joinVoice(interaction.guild, targetVc, interaction.channel);
      if (!res.ok) {
        await interaction.editReply({ content: res.error });
        return;
      }
      await interaction.editReply({
        content: res.alreadyConnected
          ? `Already connected to ${targetVc}. Type in VC chat for auto-TTS.`
          : `Joined ${targetVc}. Type in VC chat for auto-TTS, or use \`/speak channel\` to move it.`,
      });
      return;
    }

    if (['voice', 'channel', 'auto', 'unbind', 'stop'].includes(sub)) {
      const ctrl = canControlTts(interaction);
      if (!ctrl.ok) {
        await interaction.reply({
          content: `Join the same voice channel as the bot (<#${ctrl.botVoiceId}>) or have staff permissions to control TTS.`,
          flags: EPHEMERAL,
        });
        return;
      }
    }

    if (sub === 'voice') {
      const voiceKey = interaction.options.getString('voice', true);
      const saved = setTtsVoice(guildId, voiceKey);
      await interaction.reply({
        content: `TTS voice set to **${TTS_VOICES[saved].label}**.`,
        flags: EPHEMERAL,
      });
      return;
    }

    if (sub === 'channel') {
      const target = interaction.options.getChannel('channel') || interaction.channel;
      setTtsTempChannel(guildId, target.id);
      const session = getTtsSession(guildId);
      const container = buildContainer({
        color: COLORS.BRAND,
        header: '## Temporary TTS Channel',
        sections: [
          `**Channel:** ${target}\n**Voice:** \`${TTS_VOICES[session.voiceKey].label}\`\nMessages sent by members in a voice channel will be read aloud automatically (queued if music is playing).\n*Switched directly without needing \`/speak unbind\` (max 1 channel; auto-clears when the bot leaves voice).*`,
        ],
      });
      await interaction.reply(v2Payload({ container }));
      return;
    }

    if (sub === 'auto') {
      resetTtsToAutoVc(guildId);
      await interaction.reply({
        content: 'Auto-TTS switched back to follow the active voice channel text chat.',
        flags: EPHEMERAL,
      });
      return;
    }

    if (sub === 'unbind') {
      const removed = unbindTtsTempChannel(guildId);
      await interaction.reply({
        content: removed ? 'Temporary/auto-VC TTS unbound for this session.' : 'No TTS channel is currently bound.',
        flags: EPHEMERAL,
      });
      return;
    }

    if (sub === 'stop') {
      const stopped = stopTtsSession(guildId);
      await interaction.reply({
        content: stopped ? 'TTS stopped, temporary channel unbound, and disconnected.' : 'No active TTS session.',
        flags: EPHEMERAL,
      });
      return;
    }

    // sub === 'say'
    const voiceChannel = interaction.member?.voice?.channel;
    if (!voiceChannel) {
      await interaction.reply({ content: 'Join a voice channel first.', flags: EPHEMERAL });
      return;
    }

    const text = interaction.options.getString('text', true);
    const voiceOverride = interaction.options.getString('voice') || null;
    await interaction.deferReply({ flags: EPHEMERAL });

    const res = await speakInVoice({
      guild: interaction.guild,
      voiceChannel,
      text,
      voiceKey: voiceOverride,
    });
    if (!res.ok) {
      await interaction.editReply({ content: res.error });
      return;
    }
    if (res.deferred) {
      await interaction.editReply({
        content: `Queued for TTS (\`#${res.queued}\`) — will be spoken after music finishes (**${res.voiceLabel}**).`,
      });
      return;
    }
    await interaction.editReply({
      content: `Speaking in ${voiceChannel} using **${res.voiceLabel}**.`,
    });
  },
};
