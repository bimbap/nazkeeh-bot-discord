'use strict';

const { ChannelType, PermissionFlagsBits } = require('discord.js');
const {
  addLogIgnoredChannel,
  createGiveaway,
  createPoll,
  createReminder,
  deleteTag,
  getGameLeaderboard,
  getGiveaway,
  getModCase,
  getModCasesByTarget,
  getRecentModCases,
  getUserGameStats,
  setAiChatterEnabled,
  setChatterEnabled,
  setChatterMode,
  setCommandPrefix,
  setHolidayChannel,
  setLevelUpChannel,
  setLogCategoryChannel,
  setLogCategoryEnabled,
  setLogVoiceMediaEnabled,
  setTag,
  updateModCaseReason,
} = require('../../../db/repository');
const {
  buildConnect4Payload,
  buildHangmanPayload,
  buildMinesweeperPayload,
  buildNumberGuessPayload,
  buildScramblePayload,
  buildTicTacToePayload,
  buildTriviaPayload,
  buildTrueFalsePayload,
  buildWyrPayload,
  createConnect4,
  createHangman,
  createMinesweeper,
  createNumberGuess,
  createScramble,
  createTicTacToe,
  createTrivia,
  createTrueFalse,
  createWyr,
} = require('../../games');
const { buildColorContainer, EIGHT_BALL_ANSWERS } = require('../../../commands/fun');
const { buildCaseDetailContainer, buildCasesListContainer, buildLogsStatusContainer } = require('../../../commands/logs');
const { getDeletedSnipe, getEditedSnipe } = require('../../snipe');
const {
  buildGiveawayContainer,
  buildGiveawayRow,
  concludeGiveaway,
  pickUniqueWinners,
} = require('../../giveaway');
const { buildPollButtons, buildPollContainer } = require('../../poll');
const { LOG_CATEGORIES, LOG_CATEGORY_LABELS, sendLogTest } = require('../../auditLog');
const { markModeSwitched } = require('../../../social/aiChatter');
const { invalidateChatterCache } = require('../../../social/cache');
const {
  enqueue,
  getQueue,
  isDirectUrl,
  joinVoice,
  leaveVoice,
  playPrevious,
  replayCurrent,
  searchTracks,
  setLoop,
  setNowPlayingMessage,
  setVolume,
  shuffle,
  skip,
  stop,
  syncNowPlayingMessage,
  toggleAutoplay,
  togglePause,
} = require('../../../music/manager');
const {
  buildLiveNowPlayingPayload,
  buildMusicSearchComponents,
  buildMusicSearchContainer,
  createSearchSession,
} = require('../../musicUi');
const {
  buildLyricsPayload,
  createLyricsSession,
  fetchLyrics,
} = require('../../lyrics');
const { speakInVoice } = require('../../tts');
const { COLORS, V2_FLAG, buildContainer, v2Payload } = require('../../../ui/v2');
const { resolveGuildChannel, resolveGuildMember } = require('../parser');
const {
  formatMinutesLabel,
  listVoiceChannelNames,
  resolveTargetTextChannel,
  summarizeStepResult,
} = require('./shared');

async function executeCommunityAction({
  message,
  guild,
  actor,
  action,
  parsed,
  context,
  requirePerm,
  respond,
}) {
  if (action === 'help') {
    const container = buildContainer({
      color: COLORS.BRAND,
      header: '## Staff Core Commands (`@Bot perintah` / `@Bot tolong`)',
      sections: [
        '**Moderation:** `warn`, `warn list/clear`, `timeout`, `untimeout`, `kick`, `softban`, `tempban`, `ban` *(confirm)*, `unban`, `purge`, `slowmode`, `lock`/`unlock`, `nick`',
        '**Voice Mod:** `pindahin @user ke #VC`, `pindahin semua`, `mute semua` *(confirm)*, `unmute semua`, `kick/mute/deaf vc @user`',
        '**Channels:** `buat channel/vc/kategori <nama>`, `edit channel #ch ...`, `clone channel/kategori <nama>`, `hapus channel #ch` *(confirm)*',
        '**Roles:** `buat role <nama> warna <warna> hoist`, `edit role @role ...`, `align role @A di atas/bawah @B`, `hapus role @role` *(confirm)*, `kasih/cabut role @role @user`',
        '**Logger & Cases:** `set log #ch category all`, `logs status/test`, `matikan log voice_media`, `cek case #N`, `list cases`, `ubah alasan case #N ...`',
        '**Core & Music:** `giveaway`, `poll`, `announce`, `say`, `chatter mode`, `prefix`, `tag`, `remind`, `cari lagu/play/skip/pause/stop/vol/shuffle/loop/queue`, `tts`',
        '**Games, Fun & Info:** `trivia`, `tf`, `scramble`, `hangman`, `guess`, `wyr`, `ttt`, `connect4`, `minesweeper`, `game stats/lb`, `8ball`, `flip`, `color`, `snipe`, `server info`, `user info`',
      ],
      footer: 'All actions enforce native Discord permissions & role hierarchy',
    });
    if (context.collect) return { handled: true, result: summarizeStepResult('Help Menu', 'Displayed staff command list.', COLORS.BRAND) };
    return { handled: true, result: message.reply({ ...v2Payload({ container }), allowedMentions: { parse: [] } }) };
  }

  if (action === 'giveaway_start') {
    const deny = requirePerm(PermissionFlagsBits.ManageGuild, 'Manage Server');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const minutes = Math.min(10080, Math.max(1, Math.floor(Number(parsed.durationMinutes) || 60)));
    const prize = String(parsed.prize || '').trim().slice(0, 200);
    const winners = Math.min(10, Math.max(1, Math.floor(Number(parsed.winners) || 1)));
    const channel = await resolveTargetTextChannel(guild, parsed.channelId, message.channel, message);
    if (!prize || !channel) return { handled: true, result: respond('Giveaway Failed', 'Hadiah atau channel tujuan nggak valid.', COLORS.DANGER) };
    const endsAt = new Date(Date.now() + minutes * 60_000);
    const sent = await channel.send({
      ...v2Payload({
        container: buildGiveawayContainer({ prize, winner_count: winners, host_id: message.author.id, ends_at: endsAt, ended: false, entries: [], winners: [] }),
        actionRows: [buildGiveawayRow(false)],
      }),
      allowedMentions: { parse: [] },
    });
    await createGiveaway({ messageId: sent.id, guildId: guild.id, channelId: channel.id, prize, winnerCount: winners, hostId: message.author.id, endsAt });
    return { handled: true, result: respond('Giveaway Started', `**Prize:** ${prize}\n**Channel:** <#${channel.id}>\n**Duration:** \`${formatMinutesLabel(minutes)}\` · **Winners:** \`${winners}\`\n**Message ID:** \`${sent.id}\``) };
  }

  if (action === 'giveaway_end' || action === 'giveaway_reroll') {
    const deny = requirePerm(PermissionFlagsBits.ManageGuild, 'Manage Server');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const gw = await getGiveaway(String(parsed.messageId || '').trim());
    if (!gw || gw.guild_id !== guild.id) return { handled: true, result: respond('Giveaway Not Found', 'Giveaway ID nggak ditemukan.', COLORS.WARNING) };
    if (action === 'giveaway_end') {
      if (gw.ended) return { handled: true, result: respond('Already Ended', 'Giveaway ini sudah berakhir.', COLORS.WARNING) };
      await concludeGiveaway(message.client, gw);
      return { handled: true, result: respond('Giveaway Ended', `Berhasil mengakhiri **${gw.prize}**.`) };
    }
    if (!gw.ended) return { handled: true, result: respond('Not Ended Yet', 'Akhiri giveaway dulu sebelum reroll.', COLORS.WARNING) };
    const winners = pickUniqueWinners(gw.entries, gw.winner_count);
    if (winners.length === 0) return { handled: true, result: respond('No Entries', 'Tidak ada peserta untuk di-reroll.', COLORS.WARNING) };
    const winnerMentions = winners.map((id) => `<@${id}>`).join(', ');
    await message.channel.send({
      content: `🔁 Reroll **${gw.prize}**! Pemenang baru: ${winnerMentions} 🎉`,
      allowedMentions: { parse: [], users: winners },
    }).catch(() => {});
    return { handled: true, result: respond('Giveaway Rerolled', `**Prize:** ${gw.prize}\n**New Winner(s):** ${winnerMentions}`, COLORS.SUCCESS) };
  }

  if (action === 'poll_create') {
    const deny = requirePerm(PermissionFlagsBits.ManageMessages, 'Manage Messages');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const channel = await resolveTargetTextChannel(guild, parsed.channelId, message.channel, message);
    const opts = Array.isArray(parsed.options) ? parsed.options.map((o) => String(o).trim().slice(0, 72)).filter(Boolean).slice(0, 4) : [];
    const question = String(parsed.question || '').trim().slice(0, 240);
    if (!channel || !question || opts.length < 2) return { handled: true, result: respond('Poll Failed', 'Format: `poll pertanyaan | opsi 1 | opsi 2`.', COLORS.WARNING) };
    const sent = await channel.send({ ...v2Payload({ container: buildPollContainer({ question, options: opts, votes: {} }), actionRows: [buildPollButtons(opts)] }), allowedMentions: { parse: [] } });
    await createPoll({ messageId: sent.id, guildId: guild.id, channelId: channel.id, question, options: opts, createdBy: message.author.id });
    return { handled: true, result: respond('Poll Created', `**Question:** ${question}\n**Channel:** <#${channel.id}>`) };
  }

  if (action === 'announce') {
    const deny = requirePerm(PermissionFlagsBits.ManageGuild, 'Manage Server');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const channel = await resolveTargetTextChannel(guild, parsed.channelId, message.channel, message);
    const title = String(parsed.title || 'Announcement').trim().slice(0, 120);
    const content = String(parsed.content || '').trim().slice(0, 2000);
    if (!channel || !content) return { handled: true, result: respond('Announce Failed', 'Isi atau channel nggak valid.', COLORS.WARNING) };
    await channel.send({
      ...v2Payload({ container: buildContainer({ color: COLORS.GOLD, header: `## ${title}`, sections: [content], footer: `By ${message.author.tag}` }) }),
      allowedMentions: { parse: [] },
    });
    return { handled: true, result: respond('Announcement Sent', `Terkirim ke <#${channel.id}>.`) };
  }

  if (action === 'say') {
    const deny = requirePerm(PermissionFlagsBits.ManageMessages, 'Manage Messages');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const channel = await resolveTargetTextChannel(guild, parsed.channelId, message.channel, message);
    const content = String(parsed.content || '').trim().slice(0, 1800);
    if (!channel || !content) return { handled: true, result: respond('Say Failed', 'Teks atau channel nggak valid.', COLORS.WARNING) };
    await channel.send({ content, allowedMentions: { parse: ['users'] } });
    return { handled: true, result: respond('Message Sent', `Pesan terkirim ke <#${channel.id}>.`) };
  }

  if (['logs_set', 'logs_toggle', 'logs_ignore', 'logs_status', 'logs_test', 'logs_case', 'logs_cases', 'logs_reason'].includes(action)) {
    const deny = requirePerm(PermissionFlagsBits.ManageGuild, 'Manage Server');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };

    if (action === 'logs_status') {
      const container = await buildLogsStatusContainer(guild);
      if (context.collect) return { handled: true, result: summarizeStepResult('Logger Status', 'Displayed logger routes.', COLORS.BRAND) };
      return { handled: true, result: message.reply({ ...v2Payload({ container }), allowedMentions: { parse: [] } }) };
    }
    if (action === 'logs_case') {
      const row = await getModCase(guild.id, parsed.caseNumber);
      if (context.collect) return { handled: true, result: summarizeStepResult(`Case #${parsed.caseNumber}`, row ? row.action : 'Not found', row ? COLORS.BRAND : COLORS.WARNING) };
      return { handled: true, result: message.reply({ ...v2Payload({ container: buildCaseDetailContainer(row) }), allowedMentions: { parse: [] } }) };
    }
    if (action === 'logs_cases') {
      const target = parsed.targetUserId ? await resolveGuildMember(guild, parsed.targetUserId, message) : null;
      const rows = target ? await getModCasesByTarget(guild.id, target.id, 10) : await getRecentModCases(guild.id, 10);
      const title = target ? `Mod Cases — ${target.user.username}` : 'Recent Mod Cases';
      if (context.collect) return { handled: true, result: summarizeStepResult(title, `${rows.length} case(s).`, COLORS.BRAND) };
      return { handled: true, result: message.reply({ ...v2Payload({ container: buildCasesListContainer(rows, title) }), allowedMentions: { parse: [] } }) };
    }
    if (action === 'logs_reason') {
      const updated = await updateModCaseReason(guild.id, parsed.caseNumber, parsed.reason);
      if (!updated) return { handled: true, result: respond('Case Not Found', `Case \`#${parsed.caseNumber}\` nggak ditemukan.`, COLORS.WARNING) };
      return { handled: true, result: respond(`Case #${updated.case_number} Updated`, `**New Reason:** ${updated.reason}`) };
    }
    if (action === 'logs_test') {
      const cat = parsed.category === 'all' || LOG_CATEGORIES.includes(parsed.category) ? parsed.category : 'all';
      const res = await sendLogTest(guild, cat);
      const lines = [];
      if (res.sent.length) lines.push(`**Sent:** ${res.sent.join(', ')}`);
      if (res.skipped.length) lines.push(`**Skipped:** ${res.skipped.map((x) => `\`${x}\``).join(', ')}`);
      return { handled: true, result: respond('Logger Test', lines.join('\n') || 'Tidak ada route log yang aktif.', res.sent.length ? COLORS.SUCCESS : COLORS.WARNING) };
    }
    if (action === 'logs_ignore') {
      const ch = await resolveTargetTextChannel(guild, parsed.channelId, message.channel, message);
      if (!ch) return { handled: true, result: respond('Channel Error', 'Channel nggak valid.', COLORS.WARNING) };
      await addLogIgnoredChannel(guild.id, ch.id);
      invalidateChatterCache(guild.id);
      return { handled: true, result: respond('Log Ignore Updated', `Channel <#${ch.id}> diabaikan dari logger.`) };
    }
    if (action === 'logs_toggle') {
      if (parsed.category === 'voice_media') {
        await setLogVoiceMediaEnabled(guild.id, Boolean(parsed.enabled));
        invalidateChatterCache(guild.id);
        return { handled: true, result: respond('Logger Updated', `**Voice Media (Stream/Cam)** logs sekarang **${parsed.enabled ? 'ON' : 'OFF'}**.`) };
      }
      const cat = LOG_CATEGORIES.includes(parsed.category) ? parsed.category : null;
      if (!cat) return { handled: true, result: respond('Invalid Category', 'Pilih: message, mod, member, voice, server, voice_media.', COLORS.WARNING) };
      await setLogCategoryEnabled(guild.id, cat, Boolean(parsed.enabled));
      invalidateChatterCache(guild.id);
      return { handled: true, result: respond('Logger Updated', `**${LOG_CATEGORY_LABELS[cat]}** logs sekarang **${parsed.enabled ? 'ON' : 'OFF'}**.`) };
    }
    const cat = parsed.category === 'all' || LOG_CATEGORIES.includes(parsed.category) ? parsed.category : 'all';
    const ch = await resolveTargetTextChannel(guild, parsed.channelId, message.channel, message);
    if (!ch) return { handled: true, result: respond('Channel Error', 'Channel log tujuan nggak valid.', COLORS.WARNING) };
    await setLogCategoryChannel(guild.id, cat, ch.id);
    invalidateChatterCache(guild.id);
    return { handled: true, result: respond('Log Route Updated', `**${cat === 'all' ? 'Default Fallback (All)' : LOG_CATEGORY_LABELS[cat]}** logs diarahkan ke <#${ch.id}>.`) };
  }

  if (['chatter_mode', 'chatter_toggle', 'chatter_ai_toggle'].includes(action)) {
    const deny = requirePerm(PermissionFlagsBits.ManageGuild, 'Manage Server');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    if (action === 'chatter_mode') {
      const mode = ['santai', 'campur', 'tongkrongan'].includes(parsed.mode) ? parsed.mode : 'tongkrongan';
      await setChatterMode(guild.id, mode);
      markModeSwitched(guild.id);
      invalidateChatterCache(guild.id);
      return { handled: true, result: respond('Chatter Mode Updated', `Persona mode diset ke \`${mode}\`.`) };
    }
    if (action === 'chatter_ai_toggle') {
      await setAiChatterEnabled(guild.id, Boolean(parsed.enabled));
      invalidateChatterCache(guild.id);
      return { handled: true, result: respond('AI Chatter Updated', `AI chatter sekarang **${parsed.enabled ? 'ON' : 'OFF'}**.`) };
    }
    await setChatterEnabled(guild.id, Boolean(parsed.enabled));
    invalidateChatterCache(guild.id);
    return { handled: true, result: respond('Chatter Updated', `Chatter sekarang **${parsed.enabled ? 'ON' : 'OFF'}**.`) };
  }

  if (action === 'prefix_set') {
    const deny = requirePerm(PermissionFlagsBits.ManageGuild, 'Manage Server');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const saved = await setCommandPrefix(guild.id, parsed.prefix);
    invalidateChatterCache(guild.id);
    return { handled: true, result: respond('Prefix Updated', `Prefix server diubah ke \`${saved.command_prefix}\`.`) };
  }

  if (action === 'tag_set' || action === 'tag_delete') {
    const deny = requirePerm(PermissionFlagsBits.ManageGuild, 'Manage Server');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    if (action === 'tag_set') {
      const saved = await setTag(guild.id, parsed.name, parsed.content, message.author.id);
      return { handled: true, result: respond('Tag Saved', `Tag \`${saved.name}\` tersimpan.`) };
    }
    const ok = await deleteTag(guild.id, parsed.name);
    return { handled: true, result: respond(ok ? 'Tag Deleted' : 'Tag Not Found', ok ? `Tag \`${parsed.name}\` dihapus.` : 'Tag nggak ditemukan.', ok ? COLORS.SUCCESS : COLORS.WARNING) };
  }

  if (action === 'holiday_channel_set') {
    const deny = requirePerm(PermissionFlagsBits.ManageGuild, 'Manage Server');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    if (parsed.enabled === false) {
      await setHolidayChannel(guild.id, null);
      invalidateChatterCache(guild.id);
      return { handled: true, result: respond('Holiday Greetings Disabled', 'Ucapan otomatis hari besar Indonesia dimatikan.') };
    }
    const ch = await resolveTargetTextChannel(guild, parsed.channelId, message.channel, message);
    if (!ch) return { handled: true, result: respond('Channel Not Found', 'Sebut channel tujuan ucapan hari besar ya.', COLORS.WARNING) };
    const saved = await setHolidayChannel(guild.id, ch.id, parsed.pingEveryone);
    invalidateChatterCache(guild.id);
    const pingActive = Boolean(saved?.holiday_ping_everyone ?? (parsed.pingEveryone === true));
    return { handled: true, result: respond('Holiday Greetings Set', `Ucapan otomatis hari besar Indonesia diarahkan ke <#${ch.id}> (\`@everyone\`: ${pingActive ? '**ON**' : '**OFF**'}).`) };
  }

  if (action === 'levelup_channel_set') {
    const deny = requirePerm(PermissionFlagsBits.ManageGuild, 'Manage Server');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    if (parsed.enabled === false) {
      await setLevelUpChannel(guild.id, null);
      invalidateChatterCache(guild.id);
      return { handled: true, result: respond('Level-Up Channel Reset', 'Kartu level-up kembali dikirim di channel chat biasa.') };
    }
    const ch = await resolveTargetTextChannel(guild, parsed.channelId, message.channel, message);
    if (!ch) return { handled: true, result: respond('Channel Not Found', 'Sebut channel tujuan level-up ya.', COLORS.WARNING) };
    await setLevelUpChannel(guild.id, ch.id);
    invalidateChatterCache(guild.id);
    return { handled: true, result: respond('Level-Up Channel Set', `Kartu level-up diarahkan ke <#${ch.id}>.`) };
  }

  if (action === 'reminder_create') {
    const mins = Math.min(43200, Math.max(1, Math.floor(Number(parsed.durationMinutes) || 10)));
    const remindAt = new Date(Date.now() + mins * 60_000);
    await createReminder({ guildId: guild.id, channelId: message.channel.id, userId: message.author.id, message: String(parsed.message || 'Reminder').slice(0, 500), remindAt });
    return { handled: true, result: respond('Reminder Set', `Diingatkan <t:${Math.floor(remindAt.getTime() / 1000)}:R>: **${String(parsed.message || 'Reminder').slice(0, 120)}**`) };
  }

  if (action === 'music_search') {
    const query = String(parsed.query || '').trim();
    if (!query) return { handled: true, result: respond('Query Missing', 'Sebut judul lagu yang mau dicari dulu ya.', COLORS.WARNING) };
    await message.channel.sendTyping().catch(() => {});
    const tracks = await searchTracks(query, message.author.tag, 25);
    const sessionId = createSearchSession({
      ownerId: message.author.id,
      guildId: guild.id,
      query,
      tracks,
    });
    if (context.collect) {
      return { handled: true, result: summarizeStepResult('Music Search', `Found \`${tracks.length}\` result(s) for **${query}**.`, COLORS.BRAND) };
    }
    const sent = await message.reply({
      ...v2Payload({
        container: buildMusicSearchContainer(query, tracks, 0),
        actionRows: buildMusicSearchComponents(sessionId, tracks, 0),
      }),
      allowedMentions: { repliedUser: false },
    }).catch(() => null);
    return { handled: true, result: sent };
  }

  if (action === 'music_join' || action === 'music_play' || action === 'tts_say') {
    const voiceTypes = [ChannelType.GuildVoice, ChannelType.GuildStageVoice];
    const targetVc = parsed.voiceChannelRef
      ? resolveGuildChannel(guild, parsed.voiceChannelRef, voiceTypes, { message })
      : actor.voice?.channel;
    if (parsed.voiceChannelRef && !targetVc) {
      const available = listVoiceChannelNames(guild, 6);
      const hint = available ? `\n**VC tersedia:** ${available}` : '';
      return { handled: true, result: respond('Voice Channel Not Found', `Channel voice \`${parsed.voiceChannelRef}\` nggak ditemukan.${hint}`, COLORS.WARNING) };
    }
    if (!targetVc) return { handled: true, result: respond('Join VC First', 'Masuk voice channel dulu atau sebut nama VC-nya ya.', COLORS.WARNING) };

    if (action === 'music_join') {
      const res = await joinVoice(guild, targetVc, message.channel);
      if (!res?.ok) return { handled: true, result: respond('Join Failed', res?.error || 'Gagal masuk voice channel.', COLORS.WARNING) };
      return { handled: true, result: respond('Joined Voice', res.alreadyConnected ? `Sudah di <#${targetVc.id}>.` : `Masuk ke <#${targetVc.id}>.`) };
    }
    if (action === 'music_play') {
      const query = String(parsed.query || '').trim();
      if (!query) return { handled: true, result: respond('Query Missing', 'Sebut judul atau URL lagu yang mau disetel.', COLORS.WARNING) };
      if (!parsed.directPlay && !isDirectUrl(query) && !context.collect) {
        await message.channel.sendTyping().catch(() => {});
        const tracks = await searchTracks(query, message.author.tag, 25);
        const sessionId = createSearchSession({
          ownerId: message.author.id,
          guildId: guild.id,
          query,
          tracks,
        });
        const sent = await message.reply({
          ...v2Payload({
            container: buildMusicSearchContainer(query, tracks, 0),
            actionRows: buildMusicSearchComponents(sessionId, tracks, 0),
          }),
          allowedMentions: { repliedUser: false },
        }).catch(() => null);
        return { handled: true, result: sent };
      }
      const result = await enqueue(guild, targetVc, message.channel, query, message.author.tag);
      const queue = getQueue(guild.id);
      if (context.collect) {
        return { handled: true, result: respond('Queued Music', result.startedImmediately ? `Playing **${result.track.title}** di <#${targetVc.id}>.` : `Queued \`#${result.position}\` — **${result.track.title}**.`) };
      }
      const paused = queue?.player?.state?.status === 'paused';
      const payload = buildLiveNowPlayingPayload({
        queue,
        guild,
        paused,
        addedTrack: result.startedImmediately ? null : result.track,
        addedPosition: result.position,
        addedCount: result.addedCount || 1,
        playlistName: result.playlistName || null,
      });
      if (queue?.persistentCardMessage) {
        await syncNowPlayingMessage(guild.id, payload);
        return {
          handled: true,
          result: respond(
            'Queued Music',
            (result.addedCount || 1) > 1
              ? `Queued \`${result.addedCount}\` track(s) from **${result.playlistName || 'Playlist'}** di <#${queue.persistentCardMessage.channelId}>.`
              : result.startedImmediately
                ? `Now playing **${result.track.title}** di <#${targetVc.id}>.`
                : `Queued \`#${result.position}\` — **${result.track.title}**.`
          ),
        };
      }
      const sent = await message.reply({ ...payload, allowedMentions: { repliedUser: false } }).catch(() => null);
      if (sent) setNowPlayingMessage(guild.id, sent);
      return { handled: true, result: sent };
    }

    const res = await speakInVoice({ guild, voiceChannel: targetVc, text: String(parsed.text || '').trim(), sourceMessage: message });
    if (!res?.ok) return { handled: true, result: respond('TTS Failed', res?.error || 'Gagal memutar TTS.', COLORS.WARNING) };
    return { handled: true, result: respond('TTS Spoken', res.deferred ? `Diantrekan setelah musik selesai (queue \`#${res.queued}\`).` : `Membacakan di <#${targetVc.id}>.`) };
  }

  if (['music_leave', 'music_stop', 'music_skip', 'music_pause', 'music_volume', 'music_shuffle', 'music_loop', 'music_autoplay', 'music_replay', 'music_previous'].includes(action)) {
    const botVcId = guild.members?.me?.voice?.channelId || null;
    const callerVcId = actor?.voice?.channelId || null;
    const canBypass = Boolean(
      actor?.permissions?.has(PermissionFlagsBits.ManageGuild) ||
      actor?.permissions?.has(PermissionFlagsBits.MoveMembers)
    );
    if (botVcId && callerVcId !== botVcId && !canBypass) {
      return { handled: true, result: respond('Voice Control Blocked', `Masuk ke <#${botVcId}> dulu buat kontrol musik ya.`, COLORS.WARNING) };
    }
  }

  if (action === 'music_lyrics') {
    const queue = getQueue(guild.id);
    const searchTitle = parsed.query || queue?.current?.title;
    if (!searchTitle) return { handled: true, result: respond('Lyrics', 'Nggak ada lagu aktif. Sebut judul lagunya ya.', COLORS.WARNING) };
    await message.channel.sendTyping().catch(() => {});
    const result = await fetchLyrics(
      searchTitle,
      parsed.query ? 0 : (queue?.current?.durationSec || 0),
      { trackUrl: parsed.query ? null : (queue?.current?.webpageUrl || null) }
    );
    if (!result) return { handled: true, result: respond('Lyrics Not Found', `Lirik untuk **${searchTitle}** nggak ditemukan.`, COLORS.WARNING) };
    const session = createLyricsSession({ ownerId: message.author.id, ...result });
    const sent = await message.reply({
      ...buildLyricsPayload(session),
      ephemeral: undefined,
      flags: V2_FLAG,
      allowedMentions: { parse: [], repliedUser: false },
    }).catch(() => null);
    return { handled: true, result: sent };
  }
  if (action === 'music_replay') {
    const queue = getQueue(guild.id);
    if (queue?.player?.state?.status === 'paused') {
      togglePause(guild.id);
      return { handled: true, result: respond('Music Resumed', 'Playback dilanjutkan.') };
    }
    const res = await replayCurrent(guild, actor?.voice?.channel, message.channel, message.author.tag);
    if (!res.ok) return { handled: true, result: respond('Replay Failed', res.error, COLORS.WARNING) };
    return {
      handled: true,
      result: respond('Replaying', res.mode === 'current' ? `Memutar ulang **${res.track.title}** dari \`0:00\`.` : `Memutar ulang lagu terakhir: **${res.track.title}**.`),
    };
  }
  if (action === 'music_previous') {
    const idx = Math.min(10, Math.max(1, Math.floor(Number(parsed.index) || 1)));
    const res = await playPrevious(guild, actor?.voice?.channel, message.channel, message.author.tag, idx);
    if (!res.ok) return { handled: true, result: respond('Previous Failed', res.error, COLORS.WARNING) };
    return { handled: true, result: respond('Playing Previous', `Memutar lagu sebelumnya (\`#${idx}\`): **${res.track.title}**.`) };
  }
  if (action === 'music_autoplay') {
    const explicit = typeof parsed.enabled === 'boolean' ? parsed.enabled : null;
    const next = toggleAutoplay(guild.id, explicit);
    if (next === null) return { handled: true, result: respond('Autoplay Failed', 'Nggak ada musik aktif.', COLORS.WARNING) };
    return { handled: true, result: respond('Autoplay Updated', `Autoplay diset ke \`${next ? 'ON' : 'OFF'}\`.`) };
  }

  if (action === 'music_leave' || action === 'music_stop') {
    if (action === 'music_stop') stop(guild.id);
    await leaveVoice(guild.id);
    return { handled: true, result: respond('Left Voice', 'Keluar dari voice channel.') };
  }
  if (action === 'music_skip') {
    const res = skip(guild.id);
    return { handled: true, result: respond('Music Skip', res ? 'Lagu di-skip.' : 'Nggak ada lagu aktif.', res ? COLORS.SUCCESS : COLORS.WARNING) };
  }
  if (action === 'music_pause') {
    const res = togglePause(guild.id);
    const label = res === 'paused' ? 'Playback di-pause.' : res === 'resumed' ? 'Playback dilanjutkan.' : 'Nggak ada lagu aktif.';
    return { handled: true, result: respond('Music Playback', label, res === null ? COLORS.WARNING : COLORS.SUCCESS) };
  }
  if (action === 'music_volume') {
    const vol = Math.min(150, Math.max(1, Math.floor(Number(parsed.percent) || 50)));
    const applied = setVolume(guild.id, vol);
    if (applied === null) return { handled: true, result: respond('Volume Failed', 'Nggak ada musik aktif.', COLORS.WARNING) };
    return { handled: true, result: respond('Volume Updated', `Volume diset ke \`${applied}%\`.`) };
  }
  if (action === 'music_shuffle') {
    const res = shuffle(guild.id);
    if (res === null) return { handled: true, result: respond('Shuffle Failed', 'Nggak ada musik aktif.', COLORS.WARNING) };
    if (res === 0) return { handled: true, result: respond('Nothing To Shuffle', 'Minimal butuh 2 lagu di queue buat di-shuffle.', COLORS.WARNING) };
    return { handled: true, result: respond('Queue Shuffled', `Berhasil mengacak \`${res}\` lagu di queue.`) };
  }
  if (action === 'music_loop') {
    const mode = ['off', 'track', 'queue'].includes(parsed.mode) ? parsed.mode : 'track';
    const applied = setLoop(guild.id, mode);
    if (applied === null) return { handled: true, result: respond('Loop Failed', 'Nggak ada musik aktif.', COLORS.WARNING) };
    return { handled: true, result: respond('Loop Updated', `Loop mode diset ke \`${applied}\`.`) };
  }
  if (action === 'music_queue') {
    const queue = getQueue(guild.id);
    if (!queue?.current) return { handled: true, result: respond('Queue Empty', 'Nggak ada musik yang lagi diputar.', COLORS.WARNING) };
    if (context.collect) return { handled: true, result: summarizeStepResult('Music Queue', `Now playing: **${queue.current.title}** (${queue.tracks.length} queued).`, COLORS.BRAND) };
    const paused = queue?.player?.state?.status === 'paused';
    return { handled: true, result: message.reply({ ...buildLiveNowPlayingPayload({ queue, guild, paused }), allowedMentions: { repliedUser: false } }) };
  }

  if (action === 'game_play') {
    const game = String(parsed.game || 'trivia').toLowerCase();
    const hk = message.channel.id || guild.id;
    let payload = null;
    if (game === 'trivia') payload = buildTriviaPayload(createTrivia(message.author.id, parsed.category || 'all', hk));
    else if (game === 'tf') payload = buildTrueFalsePayload(createTrueFalse(message.author.id, hk));
    else if (game === 'scramble') payload = buildScramblePayload(createScramble(message.author.id, hk));
    else if (game === 'hangman') payload = buildHangmanPayload(createHangman(message.author.id, hk));
    else if (game === 'guess') payload = buildNumberGuessPayload(createNumberGuess(message.author.id));
    else if (game === 'wyr') payload = buildWyrPayload(createWyr(hk));
    else if (game === 'minesweeper') payload = buildMinesweeperPayload(createMinesweeper(message.author.id, Math.min(7, Math.max(3, Number(parsed.mines) || 4))));
    else if (game === 'tictactoe') {
      const opp = parsed.opponentUserId ? await resolveGuildMember(guild, parsed.opponentUserId, message) : null;
      payload = buildTicTacToePayload(createTicTacToe(message.author.id, opp && !opp.user?.bot && opp.id !== message.author.id ? opp.id : null));
    } else if (game === 'connect4') {
      const opp = parsed.opponentUserId ? await resolveGuildMember(guild, parsed.opponentUserId, message) : null;
      if (!opp || opp.user?.bot || opp.id === message.author.id) {
        return { handled: true, result: respond('Opponent Needed', 'Tag member lain buat main Connect 4, contoh: `@Bot tolong connect4 @user`.', COLORS.WARNING) };
      }
      payload = buildConnect4Payload(createConnect4(message.author.id, opp.id));
    }
    if (!payload) return { handled: true, result: respond('Unknown Game', 'Game nggak ditemukan.', COLORS.WARNING) };
    if (context.collect) return { handled: true, result: summarizeStepResult('Game Started', `Started **${game}**.`, COLORS.BRAND) };
    return { handled: true, result: message.reply({ ...payload, allowedMentions: { repliedUser: false } }) };
  }
  if (action === 'game_stats') {
    const targetMember = parsed.targetUserId ? await resolveGuildMember(guild, parsed.targetUserId, message) : actor;
    const target = targetMember?.user || message.author;
    const rows = await getUserGameStats(guild.id, target.id);
    const body = rows.length === 0
      ? 'Belum ada riwayat game.'
      : rows.map((r) => `**${r.gameType}:** \`${r.wins}W / ${r.losses}L\` · Streak \`${r.currentStreak}\` (Best \`${r.bestStreak}\`)`).join('\n');
    return { handled: true, result: respond(`${target.username} — Game Stats`, body, COLORS.GOLD) };
  }
  if (action === 'game_leaderboard') {
    const filter = String(parsed.filter || 'all').toLowerCase();
    const rows = await getGameLeaderboard(guild.id, filter, 10);
    const body = rows.length === 0
      ? 'Belum ada skor game tercatat.'
      : rows.map((r, i) => `\`${String(i + 1).padStart(2, '0')}\` <@${r.userId}> — \`${r.wins}W\` · Best Streak \`${r.bestStreak}\``).join('\n');
    return { handled: true, result: respond(`Game Leaderboard · ${filter}`, body, COLORS.GOLD) };
  }
  if (action === 'fun_8ball') {
    const q = String(parsed.question || '').trim().slice(0, 200);
    const a = EIGHT_BALL_ANSWERS[Math.floor(Math.random() * EIGHT_BALL_ANSWERS.length)];
    return { handled: true, result: respond('8Ball', `**Q:** ${q}\n**A:** ${a}`, COLORS.BRAND) };
  }
  if (action === 'fun_flip') return { handled: true, result: respond('Coin Flip', Math.random() < 0.5 ? '**Heads**' : '**Tails**', COLORS.BRAND) };
  if (action === 'fun_color') {
    if (context.collect) return { handled: true, result: summarizeStepResult('Color', `Color \`${parsed.hex}\``, COLORS.BRAND) };
    return { handled: true, result: message.reply({ ...v2Payload({ container: buildColorContainer(parsed.hex) }), allowedMentions: { repliedUser: false } }) };
  }
  if (action === 'snipe') {
    const isEdit = parsed.type === 'edited';
    const entry = isEdit ? getEditedSnipe(message.channel.id) : getDeletedSnipe(message.channel.id);
    if (!entry) return { handled: true, result: respond('Snipe Empty', `Nggak ada pesan yang baru di-${isEdit ? 'edit' : 'hapus'} di channel ini.`, COLORS.NEUTRAL) };
    const ts = Math.floor(entry.timestamp / 1000);
    const body = isEdit
      ? `**Author:** ${entry.authorTag}\n**Before:** ${entry.before}\n**After:** ${entry.after}\n**Time:** <t:${ts}:R>`
      : `**Author:** ${entry.authorTag}\n${entry.content || '*Attachment only*'}\n**Time:** <t:${ts}:R>`;
    return { handled: true, result: respond(isEdit ? 'Edited Message' : 'Deleted Message', body, isEdit ? COLORS.GOLD : COLORS.DANGER) };
  }
  if (action === 'server_info') {
    const chCount = guild.channels?.cache?.size || 0;
    const roleCount = Math.max(0, (guild.roles?.cache?.size || 1) - 1);
    const boostCount = guild.premiumSubscriptionCount || 0;
    return {
      handled: true,
      result: respond(
        `Server Info — ${guild.name}`,
        `**Members:** \`${guild.memberCount || 0}\`\n**Channels:** \`${chCount}\` · **Roles:** \`${roleCount}\`\n**Boosts:** \`${boostCount}\` (Tier \`${guild.premiumTier || 0}\`)`,
        COLORS.BRAND
      ),
    };
  }
  if (action === 'user_info') {
    const targetMember = await resolveGuildMember(guild, parsed.targetUserId || parsed.targetUserRef || 'self', message);
    if (!targetMember) return { handled: true, result: respond('Member Not Found', 'Member nggak ditemukan di server.', COLORS.WARNING) };
    const u = targetMember.user;
    const createdTs = u?.createdTimestamp ? `<t:${Math.floor(u.createdTimestamp / 1000)}:R>` : '-';
    const joinedTs = targetMember.joinedTimestamp ? `<t:${Math.floor(targetMember.joinedTimestamp / 1000)}:R>` : '-';
    const roles = targetMember.roles?.cache
      ? [...targetMember.roles.cache.values()].filter((r) => r.id !== guild.id).sort((a, b) => b.position - a.position).slice(0, 6).map((r) => `<@&${r.id}>`).join(', ')
      : '';
    return {
      handled: true,
      result: respond(
        `User Info — ${u?.username || targetMember.displayName}`,
        `**User:** <@${targetMember.id}> (\`${targetMember.id}\`)\n**Created:** ${createdTs} · **Joined:** ${joinedTs}\n**Roles:** ${roles || 'None'}`,
        COLORS.BRAND
      ),
    };
  }

  return { handled: false };
}

module.exports = {
  executeCommunityAction,
};
