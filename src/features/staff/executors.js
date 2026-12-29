'use strict';

const crypto = require('node:crypto');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  PermissionFlagsBits,
} = require('discord.js');
const {
  addLogIgnoredChannel,
  addWarning,
  clearWarnings,
  createGiveaway,
  createPoll,
  createReminder,
  createTempBan,
  deleteTag,
  getGameLeaderboard,
  getGiveaway,
  getUserGameStats,
  getWarnings,
  setAiChatterEnabled,
  setChatterEnabled,
  setChatterMode,
  setCommandPrefix,
  setLogCategoryChannel,
  setLogCategoryEnabled,
  setTag,
} = require('../../db/repository');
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
} = require('../games');
const { buildColorContainer, EIGHT_BALL_ANSWERS } = require('../../commands/fun');
const { getDeletedSnipe, getEditedSnipe } = require('../snipe');
const {
  buildGiveawayContainer,
  buildGiveawayRow,
  concludeGiveaway,
  pickUniqueWinners,
} = require('../giveaway');
const { buildPollButtons, buildPollContainer } = require('../poll');
const { LOG_CATEGORIES, LOG_CATEGORY_LABELS, logModAction, sendLogTest } = require('../auditLog');
const { markModeSwitched } = require('../../social/aiChatter');
const { getCachedGuildSettings, invalidateChatterCache } = require('../../social/cache');
const {
  enqueue,
  getQueue,
  joinVoice,
  leaveVoice,
  setLoop,
  setNowPlayingMessage,
  setVolume,
  shuffle,
  skip,
  stop,
  syncNowPlayingMessage,
  togglePause,
} = require('../../music/manager');
const { buildLiveNowPlayingPayload } = require('../musicUi');
const { speakInVoice } = require('../tts');
const { checkModHierarchy } = require('../../utils/permissions');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../../ui/v2');
const {
  parseColorHex,
  resolveGuildChannel,
  resolveGuildMember,
  resolveGuildRole,
} = require('./parser');

const CONFIRM_TTL_MS = 30_000;
const pendingConfirmations = new Map();

function pruneConfirmations() {
  const now = Date.now();
  for (const [token, entry] of pendingConfirmations.entries()) {
    if (entry.expiresAt <= now) pendingConfirmations.delete(token);
  }
}

function formatMinutesLabel(mins) {
  const m = Math.max(1, Math.floor(Number(mins) || 0));
  if (m % 1440 === 0) return `${m / 1440}d`;
  if (m % 60 === 0) return `${m / 60}h`;
  return `${m}m`;
}

function buildResultPayload(title, body, color = COLORS.SUCCESS, footer = 'Staff Command') {
  const container = buildContainer({
    color,
    header: `## ${title}`,
    sections: [body],
    footer,
  });
  return { ...v2Payload({ container }), allowedMentions: { parse: [] } };
}

function normalizeChannelType(val) {
  if (typeof val === 'number') return val;
  const map = {
    text: ChannelType.GuildText,
    voice: ChannelType.GuildVoice,
    category: ChannelType.GuildCategory,
    announcement: ChannelType.GuildAnnouncement,
    stage: ChannelType.GuildStageVoice,
    forum: ChannelType.GuildForum,
  };
  return map[String(val || 'text').toLowerCase()] || ChannelType.GuildText;
}

async function resolveTargetTextChannel(guild, channelId, fallbackChannel, message = null) {
  if (channelId) {
    const ch = resolveGuildChannel(guild, channelId, null, { message }) || await guild.channels.fetch(channelId).catch(() => null);
    if (ch && ch.isTextBased()) return ch;
  }
  return fallbackChannel?.isTextBased?.() ? fallbackChannel : null;
}

function listVoiceChannelNames(guild, limit = 6) {
  const voiceTypes = [ChannelType.GuildVoice, ChannelType.GuildStageVoice];
  if (!guild?.channels?.cache) return '';
  return [...guild.channels.cache.values()]
    .filter((c) => voiceTypes.includes(c.type))
    .slice(0, limit)
    .map((c) => `\`${c.name}\``)
    .join(', ');
}

function listCategoryNames(guild, limit = 6) {
  if (!guild?.channels?.cache) return '';
  return [...guild.channels.cache.values()]
    .filter((c) => c.type === ChannelType.GuildCategory)
    .slice(0, limit)
    .map((c) => `\`${c.name}\``)
    .join(', ');
}

function mapPermissionOverwrites(channel) {
  if (!channel?.permissionOverwrites?.cache) return undefined;
  return [...channel.permissionOverwrites.cache.values()].map((ow) => ({
    id: ow.id,
    type: ow.type,
    allow: ow.allow.bitfield,
    deny: ow.deny.bitfield,
  }));
}

async function cloneCategoryFull(guild, sourceCat, { newName, actorTag }) {
  const createdCat = await guild.channels.create({
    name: String(newName || sourceCat.name).trim().slice(0, 95),
    type: ChannelType.GuildCategory,
    permissionOverwrites: mapPermissionOverwrites(sourceCat),
    reason: `Cloned category by ${actorTag}`,
  });

  const allChildren = [...guild.channels.cache.values()]
    .filter((ch) => ch.parentId === sourceCat.id && ch.type !== ChannelType.GuildCategory)
    .sort((a, b) => (a.rawPosition ?? a.position ?? 0) - (b.rawPosition ?? b.position ?? 0));
  const capped = allChildren.length > 25;
  const targets = allChildren.slice(0, 25);

  let clonedCount = 0;
  let failedCount = 0;
  for (const child of targets) {
    const opts = {
      name: child.name,
      type: child.type,
      parent: createdCat.id,
      permissionOverwrites: mapPermissionOverwrites(child),
      reason: `Cloned from ${sourceCat.name} by ${actorTag}`,
    };
    if (typeof child.topic === 'string') opts.topic = child.topic;
    if (typeof child.nsfw === 'boolean') opts.nsfw = child.nsfw;
    if (typeof child.rateLimitPerUser === 'number') opts.rateLimitPerUser = child.rateLimitPerUser;
    if (child.type === ChannelType.GuildVoice || child.type === ChannelType.GuildStageVoice) {
      if (typeof child.userLimit === 'number') opts.userLimit = child.userLimit;
      if (typeof child.bitrate === 'number') opts.bitrate = child.bitrate;
    }
    const ok = await guild.channels.create(opts).then(() => true).catch(() => false);
    if (ok) clonedCount += 1;
    else failedCount += 1;
  }

  return {
    category: createdCat,
    clonedCount,
    failedCount,
    totalChildren: allChildren.length,
    capped,
  };
}

async function resolveMemberList(guild, parsed, message) {
  const refs = [];
  if (Array.isArray(parsed.targetUserIds) && parsed.targetUserIds.length > 0) {
    refs.push(...parsed.targetUserIds);
  } else if (parsed.targetUserId) {
    refs.push(parsed.targetUserId);
  } else if (parsed.targetUserRef) {
    refs.push(parsed.targetUserRef);
  }
  const seen = new Set();
  const resolved = [];
  const missing = [];
  for (const ref of refs) {
    const member = await resolveGuildMember(guild, ref, message);
    if (!member) {
      missing.push(String(ref));
      continue;
    }
    if (!seen.has(member.id)) {
      seen.add(member.id);
      resolved.push(member);
    }
  }
  return { resolved, missing };
}

function summarizeStepResult(title, body, color = COLORS.SUCCESS, extra = {}) {
  return { title, body, color, ...extra };
}

function queueConfirmation(message, { title, description, confirmLabel, payload }) {
  pruneConfirmations();
  const token = crypto.randomBytes(5).toString('hex');
  pendingConfirmations.set(token, {
    ...payload,
    ownerId: message.author.id,
    guildId: message.guild.id,
    expiresAt: Date.now() + CONFIRM_TTL_MS,
  });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`staff_confirm:${token}`).setLabel(confirmLabel).setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`staff_cancel:${token}`).setLabel('Cancel').setStyle(ButtonStyle.Secondary)
  );
  const card = buildContainer({
    color: COLORS.DANGER,
    header: `## ${title}`,
    sections: [description],
    footer: 'Expires in 30s · Only requester can confirm',
  });
  return message.reply({ ...v2Payload({ container: card, actionRows: [row] }), allowedMentions: { parse: [] } });
}

async function executeStaffOrder(message, parsed, context = {}) {
  const guild = message.guild;
  const actor = message.member;
  const perms = actor?.permissions;
  const action = String(parsed.action || '');
  const requirePerm = (bit, label) => (!perms?.has(bit) ? `Kamu nggak punya permission **${label}** buat aksi ini.` : null);
  const requireBotPerm = (bit, label) => (guild.members?.me && !guild.members.me.permissions.has(bit) ? `Bot nggak punya permission **${label}** buat aksi ini.` : null);
  const respond = (title, body, color = COLORS.SUCCESS, footer = 'Staff Command') => {
    if (context.collect) return summarizeStepResult(title, body, color);
    return message.reply(buildResultPayload(title, body, color, footer));
  };

  if (action === 'help') {
    const container = buildContainer({
      color: COLORS.BRAND,
      header: '## Staff Core Commands (`@Bot perintah` / `@Bot tolong`)',
      sections: [
        '**Moderation:** `warn`, `warn list/clear`, `timeout`, `untimeout`, `kick`, `softban`, `tempban`, `ban` *(confirm)*, `unban`, `purge`, `slowmode`, `lock`/`unlock`, `nick`',
        '**Voice Mod:** `pindahin @user ke #VC`, `pindahin semua`, `mute/unmute semua di #VC`, `kick vc @user`, `mute/unmute vc @user`, `deafen/undeafen @user`',
        '**Channels:** `buat channel/vc/kategori <nama>`, `edit channel #ch ...`, `clone channel/kategori <nama>`, `hapus channel #ch` *(confirm)*',
        '**Roles:** `buat role <nama> warna <warna> hoist`, `edit role @role ...`, `align role @A di atas/bawah @B`, `hapus role @role` *(confirm)*, `kasih/cabut role @role @user`',
        '**Core & Music:** `giveaway`, `poll`, `announce`, `say`, `logs`, `chatter mode`, `prefix`, `tag`, `remind`, `play/skip/pause/stop/vol/shuffle/loop/queue`, `tts`',
        '**Games, Fun & Info:** `trivia`, `tf`, `scramble`, `hangman`, `guess`, `wyr`, `ttt`, `connect4`, `minesweeper`, `game stats/lb`, `8ball`, `flip`, `color`, `snipe`, `server info`, `user info`',
      ],
      footer: 'All actions enforce native Discord permissions & role hierarchy',
    });
    if (context.collect) return summarizeStepResult('Help Menu', 'Displayed staff command list.', COLORS.BRAND);
    return message.reply({ ...v2Payload({ container }), allowedMentions: { parse: [] } });
  }

  // --- Giveaway ---
  if (action === 'giveaway_start') {
    const deny = requirePerm(PermissionFlagsBits.ManageGuild, 'Manage Server');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    const minutes = Math.min(10080, Math.max(1, Math.floor(Number(parsed.durationMinutes) || 60)));
    const prize = String(parsed.prize || '').trim().slice(0, 200);
    const winners = Math.min(10, Math.max(1, Math.floor(Number(parsed.winners) || 1)));
    const channel = await resolveTargetTextChannel(guild, parsed.channelId, message.channel, message);
    if (!prize || !channel) return respond('Giveaway Failed', 'Hadiah atau channel tujuan nggak valid.', COLORS.DANGER);
    const endsAt = new Date(Date.now() + minutes * 60_000);
    const sent = await channel.send(
      v2Payload({
        container: buildGiveawayContainer({ prize, winner_count: winners, host_id: message.author.id, ends_at: endsAt, ended: false, entries: [], winners: [] }),
        actionRows: [buildGiveawayRow(false)],
      })
    );
    await createGiveaway({ messageId: sent.id, guildId: guild.id, channelId: channel.id, prize, winnerCount: winners, hostId: message.author.id, endsAt });
    return respond('Giveaway Started', `**Prize:** ${prize}\n**Channel:** <#${channel.id}>\n**Duration:** \`${formatMinutesLabel(minutes)}\` · **Winners:** \`${winners}\`\n**Message ID:** \`${sent.id}\``);
  }

  if (action === 'giveaway_end' || action === 'giveaway_reroll') {
    const deny = requirePerm(PermissionFlagsBits.ManageGuild, 'Manage Server');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    const gw = await getGiveaway(String(parsed.messageId || '').trim());
    if (!gw || gw.guild_id !== guild.id) return respond('Giveaway Not Found', 'Giveaway ID nggak ditemukan.', COLORS.WARNING);
    if (action === 'giveaway_end') {
      if (gw.ended) return respond('Already Ended', 'Giveaway ini sudah berakhir.', COLORS.WARNING);
      await concludeGiveaway(message.client, gw);
      return respond('Giveaway Ended', `Berhasil mengakhiri **${gw.prize}**.`);
    }
    if (!gw.ended) return respond('Not Ended Yet', 'Akhiri giveaway dulu sebelum reroll.', COLORS.WARNING);
    const winners = pickUniqueWinners(gw.entries, gw.winner_count);
    if (winners.length === 0) return respond('No Entries', 'Tidak ada peserta untuk di-reroll.', COLORS.WARNING);
    return message.reply({ content: `🔁 Reroll **${gw.prize}**! Pemenang baru: ${winners.map((id) => `<@${id}>`).join(', ')} 🎉` });
  }

  // --- Voice Move (single, self/replied/plain-name, multi-user, or bulk) ---
  if (action === 'voice_move') {
    const deny = requirePerm(PermissionFlagsBits.MoveMembers, 'Move Members');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    if (guild.members?.me && !guild.members.me.permissions.has(PermissionFlagsBits.MoveMembers)) {
      return respond('Bot Missing Permission', 'Bot nggak punya permission **Move Members** buat pindahin member di voice.', COLORS.DANGER);
    }
    const voiceTypes = [ChannelType.GuildVoice, ChannelType.GuildStageVoice];
    const destVc = resolveGuildChannel(guild, parsed.destChannelRef, voiceTypes, { message });
    if (!destVc) {
      const available = listVoiceChannelNames(guild, 6);
      const hint = available ? `\n**VC tersedia:** ${available}` : '';
      return respond('Voice Channel Not Found', `Channel voice tujuan \`${parsed.destChannelRef || ''}\` nggak ditemukan.${hint}`, COLORS.WARNING);
    }

    if (parsed.moveAll) {
      const sourceVc = parsed.sourceChannelRef
        ? resolveGuildChannel(guild, parsed.sourceChannelRef, voiceTypes, { message })
        : actor.voice?.channel;
      if (!sourceVc) return respond('Source VC Missing', 'Sebut channel voice asal atau masuk ke VC dulu.', COLORS.WARNING);
      const members = [...sourceVc.members.values()].filter((m) => m.voice?.channelId !== destVc.id);
      let moved = 0;
      for (const m of members) {
        const ok = await m.voice.setChannel(destVc, `Bulk move by ${message.author.tag}`).then(() => true).catch(() => false);
        if (ok) moved += 1;
      }
      return respond('Voice Bulk Move', `Dipindahin \`${moved}/${members.length}\` member dari <#${sourceVc.id}> ke <#${destVc.id}>.`);
    }

    const { resolved, missing } = await resolveMemberList(guild, parsed, message);
    if (resolved.length === 0) {
      const hint = missing.length ? `\`${missing.join(', ')}\`` : 'target';
      return respond('Member Not Found', `Member ${hint} nggak ditemukan di server.`, COLORS.WARNING);
    }

    const moved = [];
    const alreadyThere = [];
    const notInVc = [];
    const failed = [];
    for (const targetMember of resolved) {
      if (!targetMember.voice?.channelId) {
        notInVc.push(`<@${targetMember.id}>`);
        continue;
      }
      if (targetMember.voice.channelId === destVc.id) {
        alreadyThere.push(`<@${targetMember.id}>`);
        continue;
      }
      const oldChId = targetMember.voice.channelId;
      const ok = await targetMember.voice.setChannel(destVc, `Moved by ${message.author.tag}`).then(() => true).catch(() => false);
      if (ok) moved.push(`<@${targetMember.id}> (<#${oldChId}> → <#${destVc.id}>)`);
      else failed.push(`<@${targetMember.id}>`);
    }

    if (resolved.length === 1) {
      if (moved.length === 1) return respond('Member Moved', moved[0]);
      if (alreadyThere.length === 1) return respond('Already In Channel', `${alreadyThere[0]} sudah ada di <#${destVc.id}>.`, COLORS.NEUTRAL);
      if (notInVc.length === 1) return respond('Not In Voice', `Member ${notInVc[0]} lagi nggak di voice channel.`, COLORS.WARNING);
      return respond('Move Failed', `Gagal pindahin ${failed[0]} ke <#${destVc.id}>.`, COLORS.DANGER);
    }

    const lines = [];
    if (moved.length) lines.push(`**Moved (${moved.length}):** ${moved.join(', ')}`);
    if (alreadyThere.length) lines.push(`**Already there:** ${alreadyThere.join(', ')}`);
    if (notInVc.length) lines.push(`**Not in VC:** ${notInVc.join(', ')}`);
    if (failed.length) lines.push(`**Failed:** ${failed.join(', ')}`);
    if (missing.length) lines.push(`**Not found:** ${missing.map((x) => `\`${x}\``).join(', ')}`);
    return respond('Voice Move Result', lines.join('\n') || 'Tidak ada member yang dipindahkan.', moved.length ? COLORS.SUCCESS : COLORS.WARNING);
  }

  // --- Voice Mute / Unmute ALL in VC ---
  if (action === 'voice_mute_all' || action === 'voice_unmute_all') {
    const deny = requirePerm(PermissionFlagsBits.MuteMembers, 'Mute Members') || requireBotPerm(PermissionFlagsBits.MuteMembers, 'Mute Members');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    const voiceTypes = [ChannelType.GuildVoice, ChannelType.GuildStageVoice];
    const targetVc = parsed.sourceChannelRef
      ? resolveGuildChannel(guild, parsed.sourceChannelRef, voiceTypes, { message })
      : actor.voice?.channel;
    if (!targetVc) return respond('Voice Channel Not Found', 'Masuk VC dulu atau sebut nama VC-nya ya.', COLORS.WARNING);
    const shouldMute = action === 'voice_mute_all';
    const members = [...targetVc.members.values()].filter((m) => !m.user?.bot && m.id !== actor.id);
    let updated = 0;
    let skipped = 0;
    for (const m of members) {
      if (shouldMute && !checkModHierarchy(actor, m.id, m, guild).ok) { skipped += 1; continue; }
      const ok = await m.voice.setMute(shouldMute, `Bulk ${shouldMute ? 'mute' : 'unmute'} by ${message.author.tag}`).then(() => true).catch(() => false);
      if (ok) updated += 1;
      else skipped += 1;
    }
    return respond(shouldMute ? 'Voice Mute All' : 'Voice Unmute All', `Berhasil ${shouldMute ? 'mute' : 'unmute'} \`${updated}\` member di <#${targetVc.id}>${skipped ? ` (\`${skipped}\` dilewati)` : ''}.`);
  }

  // --- Full Category Clone (category + all child channels + permissions) ---
  if (action === 'category_clone') {
    const deny = requirePerm(PermissionFlagsBits.ManageChannels, 'Manage Channels') || requireBotPerm(PermissionFlagsBits.ManageChannels, 'Manage Channels');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    const sourceCat = resolveGuildChannel(guild, parsed.categoryRef, [ChannelType.GuildCategory], { message });
    if (!sourceCat || sourceCat.type !== ChannelType.GuildCategory) {
      const available = listCategoryNames(guild, 6);
      const hint = available ? `\n**Kategori tersedia:** ${available}` : '';
      return respond('Category Not Found', `Kategori \`${parsed.categoryRef || ''}\` nggak ditemukan.${hint}`, COLORS.WARNING);
    }
    const res = await cloneCategoryFull(guild, sourceCat, { newName: parsed.newName, actorTag: message.author.tag });
    if (context.state) context.state.lastCreatedChannelId = res.category.id;
    const capNote = res.capped ? ' *(maks 25 channel per clone)*' : '';
    const failNote = res.failedCount ? ` · \`${res.failedCount}\` gagal` : '';
    return respond(
      'Category Cloned',
      `**Category:** \`${res.category.name}\` (<#${res.category.id}>)\n**Cloned channels:** \`${res.clonedCount}/${res.totalChildren}\`${failNote}${capNote}\n**Permissions:** Copied from \`${sourceCat.name}\`.`
    );
  }

  // --- Channel Clone (auto-delegates to full category clone if target is a category) ---
  if (action === 'channel_clone') {
    const deny = requirePerm(PermissionFlagsBits.ManageChannels, 'Manage Channels') || requireBotPerm(PermissionFlagsBits.ManageChannels, 'Manage Channels');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    const sourceCh = resolveGuildChannel(guild, parsed.channelRef || message.channel.id, null, { message });
    if (!sourceCh) return respond('Channel Not Found', 'Channel yang mau di-clone nggak ditemukan.', COLORS.WARNING);
    if (sourceCh.type === ChannelType.GuildCategory) {
      const res = await cloneCategoryFull(guild, sourceCh, { newName: parsed.newName, actorTag: message.author.tag });
      if (context.state) context.state.lastCreatedChannelId = res.category.id;
      const capNote = res.capped ? ' *(maks 25 channel per clone)*' : '';
      const failNote = res.failedCount ? ` · \`${res.failedCount}\` gagal` : '';
      return respond(
        'Category Cloned',
        `**Category:** \`${res.category.name}\` (<#${res.category.id}>)\n**Cloned channels:** \`${res.clonedCount}/${res.totalChildren}\`${failNote}${capNote}\n**Permissions:** Copied from \`${sourceCh.name}\`.`
      );
    }
    if (!sourceCh.clone) return respond('Channel Not Found', 'Channel ini nggak bisa di-clone.', COLORS.WARNING);
    const cloned = await sourceCh.clone({
      name: parsed.newName ? String(parsed.newName).slice(0, 95) : undefined,
      reason: `Cloned by ${message.author.tag}`,
    });
    if (context.state) context.state.lastCreatedChannelId = cloned.id;
    return respond('Channel Cloned', `Channel <#${cloned.id}> (\`${cloned.name}\`) berhasil di-clone dari <#${sourceCh.id}>.`);
  }

  // --- Channel CRUD ---
  if (action === 'channel_create') {
    const deny = requirePerm(PermissionFlagsBits.ManageChannels, 'Manage Channels') || requireBotPerm(PermissionFlagsBits.ManageChannels, 'Manage Channels');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    const type = normalizeChannelType(parsed.channelType);
    const parentCandidate = type !== ChannelType.GuildCategory && parsed.parentRef
      ? resolveGuildChannel(guild, parsed.parentRef, [ChannelType.GuildCategory], { message })
      : null;
    const parent = parentCandidate?.type === ChannelType.GuildCategory ? parentCandidate : null;
    const rawName = String(parsed.name || '').trim().slice(0, 95);
    const name = type === ChannelType.GuildText || type === ChannelType.GuildAnnouncement
      ? rawName.toLowerCase().replace(/\s+/g, '-')
      : rawName;
    if (!name) return respond('Invalid Name', 'Nama channel nggak boleh kosong.', COLORS.WARNING);

    let permissionOverwrites;
    let clonedFrom = null;
    if (parsed.clonePermissionsFromRef) {
      const sourceCh = resolveGuildChannel(guild, parsed.clonePermissionsFromRef, null, { message });
      if (sourceCh?.permissionOverwrites?.cache) {
        permissionOverwrites = [...sourceCh.permissionOverwrites.cache.values()].map((ow) => ({
          id: ow.id,
          type: ow.type,
          allow: ow.allow.bitfield,
          deny: ow.deny.bitfield,
        }));
        clonedFrom = sourceCh;
      }
    }

    const created = await guild.channels.create({
      name,
      type,
      parent: parent?.id || undefined,
      permissionOverwrites,
      reason: `Created by ${message.author.tag}`,
    });
    if (context.state) context.state.lastCreatedChannelId = created.id;
    const parentNote = parent ? ` di kategori **${parent.name}**` : '';
    const parentMissNote = type !== ChannelType.GuildCategory && parsed.parentRef && !parent
      ? `\n⚠️ Kategori \`${parsed.parentRef}\` nggak ketemu, channel dibuat di luar kategori.`
      : '';
    const cloneNote = clonedFrom ? ` · Akses disalin dari <#${clonedFrom.id}>` : '';
    return respond('Channel Created', `Channel <#${created.id}> (\`${created.name}\`) berhasil dibuat${parentNote}${cloneNote}.${parentMissNote}`);
  }

  if (action === 'channel_edit') {
    const deny = requirePerm(PermissionFlagsBits.ManageChannels, 'Manage Channels') || requireBotPerm(PermissionFlagsBits.ManageChannels, 'Manage Channels');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    const ch = resolveGuildChannel(guild, parsed.channelRef || message.channel.id, null, { message });
    if (!ch) return respond('Channel Not Found', 'Channel nggak ditemukan.', COLORS.WARNING);
    const patch = {};
    const changes = [];
    if (parsed.newName) {
      patch.name = ch.type === ChannelType.GuildText ? String(parsed.newName).toLowerCase().replace(/\s+/g, '-').slice(0, 95) : String(parsed.newName).slice(0, 95);
      changes.push(`Name → \`${patch.name}\``);
    }
    if (typeof parsed.topic === 'string' && ch.isTextBased?.()) {
      patch.topic = parsed.topic.slice(0, 500);
      changes.push('Topic updated');
    }
    if (parsed.slowmodeSec !== null && parsed.slowmodeSec !== undefined && ch.setRateLimitPerUser) {
      patch.rateLimitPerUser = Math.min(21600, Math.max(0, Number(parsed.slowmodeSec) || 0));
      changes.push(`Slowmode → \`${patch.rateLimitPerUser}s\``);
    }
    if (parsed.userLimit !== null && parsed.userLimit !== undefined && ch.type === ChannelType.GuildVoice) {
      patch.userLimit = Math.min(99, Math.max(0, Number(parsed.userLimit) || 0));
      changes.push(`User limit → \`${patch.userLimit}\``);
    }
    if (parsed.parentRef) {
      const parentCandidate = resolveGuildChannel(guild, parsed.parentRef, [ChannelType.GuildCategory], { message });
      if (parentCandidate?.type === ChannelType.GuildCategory) {
        patch.parent = parentCandidate.id;
        changes.push(`Category → **${parentCandidate.name}**`);
      }
    }
    let clonedFrom = null;
    if (parsed.clonePermissionsFromRef && ch.permissionOverwrites?.set) {
      const sourceCh = resolveGuildChannel(guild, parsed.clonePermissionsFromRef, null, { message });
      if (sourceCh?.permissionOverwrites?.cache) {
        const overwrites = [...sourceCh.permissionOverwrites.cache.values()].map((ow) => ({
          id: ow.id,
          type: ow.type,
          allow: ow.allow.bitfield,
          deny: ow.deny.bitfield,
        }));
        await ch.permissionOverwrites.set(overwrites, `Permissions cloned by ${message.author.tag}`);
        clonedFrom = sourceCh;
        changes.push(`Akses disalin dari <#${sourceCh.id}>`);
      }
    }
    if (changes.length === 0) return respond('Nothing To Edit', 'Sebut perubahan channel (nama/topik/slowmode/limit/kategori/akses).', COLORS.WARNING);
    if (Object.keys(patch).length > 0) await ch.edit(patch, `Edited by ${message.author.tag}`);
    return respond('Channel Updated', `Channel <#${ch.id}>:\n• ${changes.join('\n• ')}`);
  }

  if (action === 'channel_delete') {
    const deny = requirePerm(PermissionFlagsBits.ManageChannels, 'Manage Channels') || requireBotPerm(PermissionFlagsBits.ManageChannels, 'Manage Channels');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    const ch = resolveGuildChannel(guild, parsed.channelRef);
    if (!ch) return respond('Channel Not Found', 'Channel yang mau dihapus nggak ditemukan.', COLORS.WARNING);
    return queueConfirmation(message, {
      title: 'Confirm Delete Channel',
      description: `Yakin mau **HAPUS PERMANEN** channel <#${ch.id}> (\`${ch.name}\`)?`,
      confirmLabel: 'Confirm Delete',
      payload: { action: 'channel_delete', channelId: ch.id, channelName: ch.name },
    });
  }

  // --- Role CRUD & Alignment ---
  if (action === 'role_create') {
    const deny = requirePerm(PermissionFlagsBits.ManageRoles, 'Manage Roles') || requireBotPerm(PermissionFlagsBits.ManageRoles, 'Manage Roles');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    const name = String(parsed.name || '').trim().slice(0, 90);
    if (!name) return respond('Invalid Name', 'Nama role nggak boleh kosong.', COLORS.WARNING);
    const color = parseColorHex(parsed.color);
    const created = await guild.roles.create({
      name,
      colors: color ? { primaryColor: color } : undefined,
      color: color || undefined,
      hoist: Boolean(parsed.hoist),
      mentionable: Boolean(parsed.mentionable),
      reason: `Created by ${message.author.tag}`,
    });
    if (context.state) context.state.lastCreatedRoleId = created.id;
    return respond('Role Created', `Role <@&${created.id}> (\`${created.name}\`) berhasil dibuat${color ? ` · Color \`${color}\`` : ''}${parsed.hoist ? ' · Hoisted' : ''}.`);
  }

  if (action === 'role_edit') {
    const deny = requirePerm(PermissionFlagsBits.ManageRoles, 'Manage Roles') || requireBotPerm(PermissionFlagsBits.ManageRoles, 'Manage Roles');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    const role = resolveGuildRole(guild, parsed.roleRef);
    if (!role || role.managed || (guild.members.me && role.position >= guild.members.me.roles.highest.position)) {
      return respond('Role Error', 'Role nggak ditemukan atau lebih tinggi dari bot.', COLORS.DANGER);
    }
    if (actor.id !== guild.ownerId && role.position >= actor.roles.highest.position) {
      return respond('Role Error', 'Role setara/lebih tinggi dari role kamu.', COLORS.DANGER);
    }
    const patch = {};
    const changes = [];
    if (parsed.newName) { patch.name = String(parsed.newName).slice(0, 90); changes.push(`Name → \`${patch.name}\``); }
    const color = parseColorHex(parsed.color);
    if (color) { patch.color = color; changes.push(`Color → \`${color}\``); }
    if (typeof parsed.hoist === 'boolean') { patch.hoist = parsed.hoist; changes.push(`Hoist → \`${parsed.hoist}\``); }
    if (typeof parsed.mentionable === 'boolean') { patch.mentionable = parsed.mentionable; changes.push(`Mentionable → \`${parsed.mentionable}\``); }
    if (changes.length === 0) return respond('Nothing To Edit', 'Sebut perubahan role (nama/warna/hoist/mentionable).', COLORS.WARNING);
    await role.edit(patch, `Edited by ${message.author.tag}`);
    return respond('Role Updated', `Role <@&${role.id}>:\n• ${changes.join('\n• ')}`);
  }

  if (action === 'role_align') {
    const deny = requirePerm(PermissionFlagsBits.ManageRoles, 'Manage Roles') || requireBotPerm(PermissionFlagsBits.ManageRoles, 'Manage Roles');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    const role = resolveGuildRole(guild, parsed.roleRef);
    const anchor = resolveGuildRole(guild, parsed.anchorRef);
    if (!role || !anchor || role.id === anchor.id) {
      return respond('Role Not Found', 'Pastikan role target dan role patokan valid & berbeda.', COLORS.WARNING);
    }
    if (role.managed || (guild.members.me && role.position >= guild.members.me.roles.highest.position)) {
      return respond('Role Error', 'Role target lebih tinggi dari bot atau dikelola integrasi.', COLORS.DANGER);
    }
    const above = parsed.position === 'above';
    let targetPos = above ? anchor.position + 1 : Math.max(1, anchor.position);
    const maxBotPos = guild.members.me ? Math.max(1, guild.members.me.roles.highest.position - 1) : targetPos;
    const maxActorPos = actor.id === guild.ownerId ? maxBotPos : Math.max(1, actor.roles.highest.position - 1);
    targetPos = Math.min(targetPos, maxBotPos, maxActorPos);
    await role.setPosition(targetPos, { reason: `Aligned by ${message.author.tag}` });
    return respond('Role Aligned', `Role <@&${role.id}> dipindahkan **${above ? 'di atas' : 'di bawah'}** <@&${anchor.id}> (pos \`${targetPos}\`).`);
  }

  if (action === 'role_delete') {
    const deny = requirePerm(PermissionFlagsBits.ManageRoles, 'Manage Roles') || requireBotPerm(PermissionFlagsBits.ManageRoles, 'Manage Roles');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    const role = resolveGuildRole(guild, parsed.roleRef);
    if (!role || role.managed || (guild.members.me && role.position >= guild.members.me.roles.highest.position)) {
      return respond('Role Error', 'Role nggak valid atau lebih tinggi dari bot.', COLORS.DANGER);
    }
    return queueConfirmation(message, {
      title: 'Confirm Delete Role',
      description: `Yakin mau **HAPUS PERMANEN** role <@&${role.id}> (\`${role.name}\`)?`,
      confirmLabel: 'Confirm Delete',
      payload: { action: 'role_delete', roleId: role.id, roleName: role.name },
    });
  }

  // --- Community & Config ---
  if (action === 'poll_create') {
    const deny = requirePerm(PermissionFlagsBits.ManageMessages, 'Manage Messages') || requireBotPerm(PermissionFlagsBits.ManageMessages, 'Manage Messages');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    const channel = await resolveTargetTextChannel(guild, parsed.channelId, message.channel, message);
    const opts = Array.isArray(parsed.options) ? parsed.options.map((o) => String(o).trim().slice(0, 72)).filter(Boolean).slice(0, 4) : [];
    const question = String(parsed.question || '').trim().slice(0, 240);
    if (!channel || !question || opts.length < 2) return respond('Poll Failed', 'Format: `poll pertanyaan | opsi 1 | opsi 2`.', COLORS.WARNING);
    const sent = await channel.send({ ...v2Payload({ container: buildPollContainer({ question, options: opts, votes: {} }), actionRows: [buildPollButtons(opts)] }), allowedMentions: { parse: [] } });
    await createPoll({ messageId: sent.id, guildId: guild.id, channelId: channel.id, question, options: opts, createdBy: message.author.id });
    return respond('Poll Created', `**Question:** ${question}\n**Channel:** <#${channel.id}>`);
  }

  if (action === 'announce') {
    const deny = requirePerm(PermissionFlagsBits.ManageGuild, 'Manage Server');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    const channel = await resolveTargetTextChannel(guild, parsed.channelId, message.channel, message);
    const title = String(parsed.title || 'Announcement').trim().slice(0, 120);
    const content = String(parsed.content || '').trim().slice(0, 2000);
    if (!channel || !content) return respond('Announce Failed', 'Isi atau channel nggak valid.', COLORS.WARNING);
    await channel.send(v2Payload({ container: buildContainer({ color: COLORS.GOLD, header: `## ${title}`, sections: [content], footer: `By ${message.author.tag}` }) }));
    return respond('Announcement Sent', `Terkirim ke <#${channel.id}>.`);
  }

  if (action === 'say') {
    const deny = requirePerm(PermissionFlagsBits.ManageMessages, 'Manage Messages') || requireBotPerm(PermissionFlagsBits.ManageMessages, 'Manage Messages');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    const channel = await resolveTargetTextChannel(guild, parsed.channelId, message.channel, message);
    const content = String(parsed.content || '').trim().slice(0, 1800);
    if (!channel || !content) return respond('Say Failed', 'Teks atau channel nggak valid.', COLORS.WARNING);
    await channel.send({ content, allowedMentions: { parse: ['users'] } });
    return respond('Message Sent', `Pesan terkirim ke <#${channel.id}>.`);
  }

  if (action === 'purge') {
    const deny = requirePerm(PermissionFlagsBits.ManageMessages, 'Manage Messages') || requireBotPerm(PermissionFlagsBits.ManageMessages, 'Manage Messages');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    const channel = await resolveTargetTextChannel(guild, parsed.channelId, message.channel, message);
    const amount = Math.min(100, Math.max(1, Math.floor(Number(parsed.amount) || 0)));
    if (!channel?.bulkDelete || !amount) return respond('Purge Failed', 'Jumlah pesan atau channel nggak valid.', COLORS.WARNING);
    let deletedCount = 0;
    if (parsed.targetUserId) {
      const batch = await channel.messages.fetch({ limit: Math.min(100, amount * 2) }).catch(() => null);
      const targets = batch ? [...batch.values()].filter((m) => m.author.id === parsed.targetUserId).slice(0, amount) : [];
      const res = targets.length > 0 ? await channel.bulkDelete(targets, true).catch(() => null) : null;
      deletedCount = res?.size || 0;
    } else {
      const res = await channel.bulkDelete(amount, true).catch(() => null);
      deletedCount = res?.size || 0;
    }
    void logModAction(guild, { action: 'Purge', moderator: `${message.author}`, detail: `Deleted \`${deletedCount}\` message(s) in <#${channel.id}>`, color: COLORS.WARNING });
    return respond('Messages Purged', `Hapus \`${deletedCount}\` pesan di <#${channel.id}>.`);
  }

  if (action === 'slowmode') {
    const deny = requirePerm(PermissionFlagsBits.ManageChannels, 'Manage Channels') || requireBotPerm(PermissionFlagsBits.ManageChannels, 'Manage Channels');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    const ch = await resolveTargetTextChannel(guild, parsed.channelId, message.channel, message);
    const sec = Math.min(21600, Math.max(0, Math.floor(Number(parsed.seconds) || 0)));
    if (!ch?.setRateLimitPerUser) return respond('Slowmode Failed', 'Channel nggak mendukung slowmode.', COLORS.WARNING);
    await ch.setRateLimitPerUser(sec, `By ${message.author.tag}`);
    return respond('Slowmode Updated', `Slowmode <#${ch.id}> diset ke \`${sec}s\`.`);
  }

  if (action === 'lock' || action === 'unlock') {
    const deny = requirePerm(PermissionFlagsBits.ManageChannels, 'Manage Channels') || requireBotPerm(PermissionFlagsBits.ManageChannels, 'Manage Channels');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    const ch = await resolveTargetTextChannel(guild, parsed.channelId, message.channel, message);
    if (!ch?.permissionOverwrites) return respond('Channel Error', 'Channel nggak ditemukan.', COLORS.WARNING);
    const locked = action === 'lock';
    await ch.permissionOverwrites.edit(guild.roles.everyone, { SendMessages: locked ? false : null }, { reason: parsed.reason || `By ${message.author.tag}` });
    void logModAction(guild, { action: locked ? 'Channel Lock' : 'Channel Unlock', moderator: `${message.author}`, detail: `<#${ch.id}>`, reason: parsed.reason || null, color: locked ? COLORS.DANGER : COLORS.SUCCESS });
    return respond(locked ? 'Channel Locked' : 'Channel Unlocked', `<#${ch.id}> berhasil ${locked ? 'dikunci' : 'dibuka'}.`);
  }

  if (action === 'logs_set' || action === 'logs_toggle' || action === 'logs_ignore' || action === 'logs_status' || action === 'logs_test') {
    const deny = requirePerm(PermissionFlagsBits.ManageGuild, 'Manage Server');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    if (action === 'logs_status') {
      const s = await getCachedGuildSettings(guild.id).catch(() => null);
      const disabled = Array.isArray(s?.log_disabled_categories) ? s.log_disabled_categories.map(String) : [];
      const fallback = s?.audit_log_channel_id ? `<#${s.audit_log_channel_id}>` : '`Not set`';
      const lines = [`**Default Fallback (All):** ${fallback}`];
      const keyMap = {
        message: 'log_message_channel_id',
        mod: 'log_mod_channel_id',
        member: 'log_member_channel_id',
        voice: 'log_voice_channel_id',
        server: 'log_server_channel_id',
      };
      for (const cat of LOG_CATEGORIES) {
        const state = disabled.includes(cat) ? '`OFF`' : '`ON`';
        const route = s?.[keyMap[cat]] ? `<#${s[keyMap[cat]]}>` : '*(fallback)*';
        lines.push(`**${LOG_CATEGORY_LABELS[cat]}:** ${state} → ${route}`);
      }
      const ignored = Array.isArray(s?.log_ignored_channels) && s.log_ignored_channels.length > 0
        ? s.log_ignored_channels.map((id) => `<#${id}>`).join(', ')
        : '`None`';
      lines.push(`**Ignored:** ${ignored}`);
      return respond('Logger Status', lines.join('\n'), COLORS.BRAND);
    }
    if (action === 'logs_test') {
      const cat = parsed.category === 'all' || LOG_CATEGORIES.includes(parsed.category) ? parsed.category : 'all';
      const res = await sendLogTest(guild, cat);
      const lines = [];
      if (res.sent.length) lines.push(`**Sent:** ${res.sent.join(', ')}`);
      if (res.skipped.length) lines.push(`**Skipped:** ${res.skipped.map((x) => `\`${x}\``).join(', ')}`);
      return respond('Logger Test', lines.join('\n') || 'Tidak ada route log yang aktif.', res.sent.length ? COLORS.SUCCESS : COLORS.WARNING);
    }
    if (action === 'logs_ignore') {
      const ch = await resolveTargetTextChannel(guild, parsed.channelId, message.channel, message);
      if (!ch) return respond('Channel Error', 'Channel nggak valid.', COLORS.WARNING);
      await addLogIgnoredChannel(guild.id, ch.id);
      invalidateChatterCache(guild.id);
      return respond('Log Ignore Updated', `Channel <#${ch.id}> diabaikan dari logger.`);
    }
    if (action === 'logs_toggle') {
      const cat = LOG_CATEGORIES.includes(parsed.category) ? parsed.category : null;
      if (!cat) return respond('Invalid Category', 'Pilih: message, mod, member, voice, server.', COLORS.WARNING);
      await setLogCategoryEnabled(guild.id, cat, Boolean(parsed.enabled));
      invalidateChatterCache(guild.id);
      return respond('Logger Updated', `**${LOG_CATEGORY_LABELS[cat]}** logs sekarang **${parsed.enabled ? 'ON' : 'OFF'}**.`);
    }
    const cat = parsed.category === 'all' || LOG_CATEGORIES.includes(parsed.category) ? parsed.category : 'all';
    const ch = await resolveTargetTextChannel(guild, parsed.channelId, message.channel, message);
    if (!ch) return respond('Channel Error', 'Channel log tujuan nggak valid.', COLORS.WARNING);
    await setLogCategoryChannel(guild.id, cat, ch.id);
    invalidateChatterCache(guild.id);
    return respond('Log Route Updated', `**${cat === 'all' ? 'Default Fallback (All)' : LOG_CATEGORY_LABELS[cat]}** logs diarahkan ke <#${ch.id}>.`);
  }

  if (action === 'chatter_mode' || action === 'chatter_toggle' || action === 'chatter_ai_toggle') {
    const deny = requirePerm(PermissionFlagsBits.ManageGuild, 'Manage Server');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    if (action === 'chatter_mode') {
      const mode = ['santai', 'campur', 'tongkrongan'].includes(parsed.mode) ? parsed.mode : 'tongkrongan';
      await setChatterMode(guild.id, mode);
      markModeSwitched(guild.id);
      invalidateChatterCache(guild.id);
      return respond('Chatter Mode Updated', `Persona mode diset ke \`${mode}\`.`);
    }
    if (action === 'chatter_ai_toggle') {
      await setAiChatterEnabled(guild.id, Boolean(parsed.enabled));
      invalidateChatterCache(guild.id);
      return respond('AI Chatter Updated', `AI chatter sekarang **${parsed.enabled ? 'ON' : 'OFF'}**.`);
    }
    await setChatterEnabled(guild.id, Boolean(parsed.enabled));
    invalidateChatterCache(guild.id);
    return respond('Chatter Updated', `Chatter sekarang **${parsed.enabled ? 'ON' : 'OFF'}**.`);
  }

  if (action === 'prefix_set') {
    const deny = requirePerm(PermissionFlagsBits.ManageGuild, 'Manage Server');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    const saved = await setCommandPrefix(guild.id, parsed.prefix);
    invalidateChatterCache(guild.id);
    return respond('Prefix Updated', `Prefix server diubah ke \`${saved.command_prefix}\`.`);
  }

  if (action === 'tag_set' || action === 'tag_delete') {
    const deny = requirePerm(PermissionFlagsBits.ManageGuild, 'Manage Server');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    if (action === 'tag_set') {
      const saved = await setTag(guild.id, parsed.name, parsed.content, message.author.id);
      return respond('Tag Saved', `Tag \`${saved.name}\` tersimpan.`);
    }
    const ok = await deleteTag(guild.id, parsed.name);
    return respond(ok ? 'Tag Deleted' : 'Tag Not Found', ok ? `Tag \`${parsed.name}\` dihapus.` : 'Tag nggak ditemukan.', ok ? COLORS.SUCCESS : COLORS.WARNING);
  }

  if (action === 'reminder_create') {
    const mins = Math.min(43200, Math.max(1, Math.floor(Number(parsed.durationMinutes) || 10)));
    const remindAt = new Date(Date.now() + mins * 60_000);
    await createReminder({ guildId: guild.id, channelId: message.channel.id, userId: message.author.id, message: String(parsed.message || 'Reminder').slice(0, 500), remindAt });
    return respond('Reminder Set', `Diingatkan <t:${Math.floor(remindAt.getTime() / 1000)}:R>: **${String(parsed.message || 'Reminder').slice(0, 120)}**`);
  }

  // --- Music & TTS ---
  if (action === 'music_join' || action === 'music_play' || action === 'tts_say') {
    const voiceTypes = [ChannelType.GuildVoice, ChannelType.GuildStageVoice];
    const targetVc = parsed.voiceChannelRef
      ? resolveGuildChannel(guild, parsed.voiceChannelRef, voiceTypes, { message })
      : actor.voice?.channel;
    if (parsed.voiceChannelRef && !targetVc) {
      const available = listVoiceChannelNames(guild, 6);
      const hint = available ? `\n**VC tersedia:** ${available}` : '';
      return respond('Voice Channel Not Found', `Channel voice \`${parsed.voiceChannelRef}\` nggak ditemukan.${hint}`, COLORS.WARNING);
    }
    if (!targetVc) {
      return respond('Join VC First', 'Masuk voice channel dulu atau sebut nama VC-nya ya.', COLORS.WARNING);
    }

    if (action === 'music_join') {
      const res = await joinVoice(guild, targetVc, message.channel);
      if (!res?.ok) return respond('Join Failed', res?.error || 'Gagal masuk voice channel.', COLORS.WARNING);
      return respond('Joined Voice', res.alreadyConnected ? `Sudah di <#${targetVc.id}>.` : `Masuk ke <#${targetVc.id}>.`);
    }

    if (action === 'music_play') {
      const query = String(parsed.query || '').trim();
      if (!query) return respond('Query Missing', 'Sebut judul atau URL lagu yang mau disetel.', COLORS.WARNING);
      const result = await enqueue(guild, targetVc, message.channel, query, message.author.tag);
      const queue = getQueue(guild.id);
      if (context.collect) {
        return respond('Queued Music', result.startedImmediately ? `Playing **${result.track.title}** di <#${targetVc.id}>.` : `Queued \`#${result.position}\` — **${result.track.title}**.`);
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
        return respond(
          'Queued Music',
          (result.addedCount || 1) > 1
            ? `Queued \`${result.addedCount}\` track(s) from **${result.playlistName || 'Playlist'}** di <#${queue.persistentCardMessage.channelId}>.`
            : result.startedImmediately
              ? `Now playing **${result.track.title}** di <#${targetVc.id}>.`
              : `Queued \`#${result.position}\` — **${result.track.title}**.`
        );
      }
      const sent = await message.reply({ ...payload, allowedMentions: { repliedUser: false } }).catch(() => null);
      if (sent) setNowPlayingMessage(guild.id, sent);
      return sent;
    }

    const text = String(parsed.text || '').trim();
    const res = await speakInVoice({ guild, voiceChannel: targetVc, text });
    if (!res?.ok) return respond('TTS Failed', res?.error || 'Gagal memutar TTS.', COLORS.WARNING);
    return respond('TTS Spoken', res.deferred ? `Diantrekan setelah musik selesai (queue \`#${res.queued}\`).` : `Membacakan di <#${targetVc.id}>.`);
  }
  if (action === 'music_leave' || action === 'music_stop') {
    if (action === 'music_stop') stop(guild.id);
    await leaveVoice(guild.id);
    return respond('Left Voice', 'Keluar dari voice channel.');
  }
  if (action === 'music_skip') {
    const res = skip(guild.id);
    return respond('Music Skip', res ? 'Lagu di-skip.' : 'Nggak ada lagu aktif.', res ? COLORS.SUCCESS : COLORS.WARNING);
  }
  if (action === 'music_pause') {
    const res = togglePause(guild.id);
    const label = res === 'paused' ? 'Playback di-pause.' : res === 'resumed' ? 'Playback dilanjutkan.' : 'Nggak ada lagu aktif.';
    return respond('Music Playback', label, res === null ? COLORS.WARNING : COLORS.SUCCESS);
  }
  if (action === 'music_volume') {
    const vol = Math.min(150, Math.max(1, Math.floor(Number(parsed.percent) || 50)));
    const applied = setVolume(guild.id, vol);
    if (applied === null) return respond('Volume Failed', 'Nggak ada musik aktif.', COLORS.WARNING);
    return respond('Volume Updated', `Volume diset ke \`${applied}%\`.`);
  }
  if (action === 'music_shuffle') {
    const res = shuffle(guild.id);
    if (res === null) return respond('Shuffle Failed', 'Nggak ada musik aktif.', COLORS.WARNING);
    if (res === 0) return respond('Nothing To Shuffle', 'Minimal butuh 2 lagu di queue buat di-shuffle.', COLORS.WARNING);
    return respond('Queue Shuffled', `Berhasil mengacak \`${res}\` lagu di queue.`);
  }
  if (action === 'music_loop') {
    const mode = ['off', 'track', 'queue'].includes(parsed.mode) ? parsed.mode : 'track';
    const applied = setLoop(guild.id, mode);
    if (applied === null) return respond('Loop Failed', 'Nggak ada musik aktif.', COLORS.WARNING);
    return respond('Loop Updated', `Loop mode diset ke \`${applied}\`.`);
  }
  if (action === 'music_queue') {
    const queue = getQueue(guild.id);
    if (!queue?.current) return respond('Queue Empty', 'Nggak ada musik yang lagi diputar.', COLORS.WARNING);
    if (context.collect) return summarizeStepResult('Music Queue', `Now playing: **${queue.current.title}** (${queue.tracks.length} queued).`, COLORS.BRAND);
    const paused = queue?.player?.state?.status === 'paused';
    const payload = buildLiveNowPlayingPayload({ queue, guild, paused });
    return message.reply({ ...payload, allowedMentions: { repliedUser: false } });
  }

  // --- Games, Fun, Snipe & Info ---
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
        return respond('Opponent Needed', 'Tag member lain buat main Connect 4, contoh: `@Bot tolong connect4 @user`.', COLORS.WARNING);
      }
      payload = buildConnect4Payload(createConnect4(message.author.id, opp.id));
    }
    if (!payload) return respond('Unknown Game', 'Game nggak ditemukan.', COLORS.WARNING);
    if (context.collect) return summarizeStepResult('Game Started', `Started **${game}**.`, COLORS.BRAND);
    return message.reply({ ...payload, allowedMentions: { repliedUser: false } });
  }
  if (action === 'game_stats') {
    const targetMember = parsed.targetUserId ? await resolveGuildMember(guild, parsed.targetUserId, message) : actor;
    const target = targetMember?.user || message.author;
    const rows = await getUserGameStats(guild.id, target.id);
    const body = rows.length === 0
      ? 'Belum ada riwayat game.'
      : rows.map((r) => `**${r.gameType}:** \`${r.wins}W / ${r.losses}L\` · Streak \`${r.currentStreak}\` (Best \`${r.bestStreak}\`)`).join('\n');
    return respond(`${target.username} — Game Stats`, body, COLORS.GOLD);
  }
  if (action === 'game_leaderboard') {
    const filter = String(parsed.filter || 'all').toLowerCase();
    const rows = await getGameLeaderboard(guild.id, filter, 10);
    const body = rows.length === 0
      ? 'Belum ada skor game tercatat.'
      : rows.map((r, i) => `\`${String(i + 1).padStart(2, '0')}\` <@${r.userId}> — \`${r.wins}W\` · Best Streak \`${r.bestStreak}\``).join('\n');
    return respond(`Game Leaderboard · ${filter}`, body, COLORS.GOLD);
  }
  if (action === 'fun_8ball') {
    const q = String(parsed.question || '').trim().slice(0, 200);
    const a = EIGHT_BALL_ANSWERS[Math.floor(Math.random() * EIGHT_BALL_ANSWERS.length)];
    return respond('8Ball', `**Q:** ${q}\n**A:** ${a}`, COLORS.BRAND);
  }
  if (action === 'fun_flip') {
    return respond('Coin Flip', Math.random() < 0.5 ? '**Heads**' : '**Tails**', COLORS.BRAND);
  }
  if (action === 'fun_color') {
    if (context.collect) return summarizeStepResult('Color', `Color \`${parsed.hex}\``, COLORS.BRAND);
    return message.reply({ ...v2Payload({ container: buildColorContainer(parsed.hex) }), allowedMentions: { repliedUser: false } });
  }
  if (action === 'snipe') {
    const isEdit = parsed.type === 'edited';
    const entry = isEdit ? getEditedSnipe(message.channel.id) : getDeletedSnipe(message.channel.id);
    if (!entry) return respond('Snipe Empty', `Nggak ada pesan yang baru di-${isEdit ? 'edit' : 'hapus'} di channel ini.`, COLORS.NEUTRAL);
    const ts = Math.floor(entry.timestamp / 1000);
    const body = isEdit
      ? `**Author:** ${entry.authorTag}\n**Before:** ${entry.before}\n**After:** ${entry.after}\n**Time:** <t:${ts}:R>`
      : `**Author:** ${entry.authorTag}\n${entry.content || '*Attachment only*'}\n**Time:** <t:${ts}:R>`;
    return respond(isEdit ? 'Edited Message' : 'Deleted Message', body, isEdit ? COLORS.GOLD : COLORS.DANGER);
  }
  if (action === 'server_info') {
    const chCount = guild.channels?.cache?.size || 0;
    const roleCount = Math.max(0, (guild.roles?.cache?.size || 1) - 1);
    const boostCount = guild.premiumSubscriptionCount || 0;
    const body = `**Members:** \`${guild.memberCount || 0}\`\n**Channels:** \`${chCount}\` · **Roles:** \`${roleCount}\`\n**Boosts:** \`${boostCount}\` (Tier \`${guild.premiumTier || 0}\`)`;
    return respond(`Server Info — ${guild.name}`, body, COLORS.BRAND);
  }
  if (action === 'user_info') {
    const targetMember = await resolveGuildMember(guild, parsed.targetUserId || parsed.targetUserRef || 'self', message);
    if (!targetMember) return respond('Member Not Found', 'Member nggak ditemukan di server.', COLORS.WARNING);
    const u = targetMember.user;
    const createdTs = u?.createdTimestamp ? `<t:${Math.floor(u.createdTimestamp / 1000)}:R>` : '-';
    const joinedTs = targetMember.joinedTimestamp ? `<t:${Math.floor(targetMember.joinedTimestamp / 1000)}:R>` : '-';
    const roles = targetMember.roles?.cache
      ? [...targetMember.roles.cache.values()].filter((r) => r.id !== guild.id).sort((a, b) => b.position - a.position).slice(0, 6).map((r) => `<@&${r.id}>`).join(', ')
      : '';
    return respond(`User Info — ${u?.username || targetMember.displayName}`, `**User:** <@${targetMember.id}> (\`${targetMember.id}\`)\n**Created:** ${createdTs} · **Joined:** ${joinedTs}\n**Roles:** ${roles || 'None'}`, COLORS.BRAND);
  }

  // --- Unban by User ID ---
  if (action === 'unban') {
    const deny = requirePerm(PermissionFlagsBits.BanMembers, 'Ban Members');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    const userId = String(parsed.userId || '').trim();
    if (!/^\d{17,20}$/.test(userId)) return respond('Invalid ID', 'User ID tidak valid.', COLORS.WARNING);
    await guild.members.unban(userId, parsed.reason || `Unbanned by ${message.author.tag}`);
    void logModAction(guild, { action: 'Unban', moderator: `${message.author}`, target: `\`${userId}\``, reason: parsed.reason || null, color: COLORS.SUCCESS });
    return respond('User Unbanned', `User \`${userId}\` berhasil di-unban.`);
  }

  // --- Multi-User Voice Mod & Role Add/Remove ---
  if (['voice_kick', 'voice_mute', 'voice_unmute', 'voice_deafen', 'voice_undeafen'].includes(action)) {
    const permMap = {
      voice_kick: [PermissionFlagsBits.MoveMembers, 'Move Members'],
      voice_mute: [PermissionFlagsBits.MuteMembers, 'Mute Members'],
      voice_unmute: [PermissionFlagsBits.MuteMembers, 'Mute Members'],
      voice_deafen: [PermissionFlagsBits.DeafenMembers, 'Deafen Members'],
      voice_undeafen: [PermissionFlagsBits.DeafenMembers, 'Deafen Members'],
    };
    const [permBit, permLabel] = permMap[action];
    const deny = requirePerm(permBit, permLabel);
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    const { resolved, missing } = await resolveMemberList(guild, parsed, message);
    if (resolved.length === 0) return respond('Target Missing', missing.length ? `Member \`${missing.join(', ')}\` nggak ditemukan.` : 'Tag member yang mau ditindak dulu ya.', COLORS.WARNING);

    const okList = [];
    const blocked = [];
    for (const targetMember of resolved) {
      if (['voice_kick', 'voice_mute', 'voice_deafen'].includes(action)) {
        const hierarchy = checkModHierarchy(actor, targetMember.id, targetMember, guild);
        if (!hierarchy.ok) { blocked.push(`<@${targetMember.id}>`); continue; }
      }
      if (action === 'voice_kick') {
        if (!targetMember.voice?.channelId) { blocked.push(`<@${targetMember.id}> (not in VC)`); continue; }
        await targetMember.voice.setChannel(null, parsed.reason || `Voice kick by ${message.author.tag}`);
      } else if (action === 'voice_mute' || action === 'voice_unmute') {
        await targetMember.voice.setMute(action === 'voice_mute', parsed.reason || `By ${message.author.tag}`);
      } else {
        await targetMember.voice.setDeaf(action === 'voice_deafen', parsed.reason || `By ${message.author.tag}`);
      }
      okList.push(`<@${targetMember.id}>`);
    }
    const labelMap = {
      voice_kick: 'Voice Disconnected',
      voice_mute: 'Voice Muted',
      voice_unmute: 'Voice Unmuted',
      voice_deafen: 'Voice Deafened',
      voice_undeafen: 'Voice Undeafened',
    };
    const lines = [];
    if (okList.length) lines.push(`**Done:** ${okList.join(', ')}`);
    if (blocked.length) lines.push(`**Skipped/Blocked:** ${blocked.join(', ')}`);
    if (missing.length) lines.push(`**Not found:** ${missing.map((x) => `\`${x}\``).join(', ')}`);
    return respond(labelMap[action], lines.join('\n'), okList.length ? COLORS.SUCCESS : COLORS.WARNING);
  }

  if (action === 'role_add' || action === 'role_remove') {
    const deny = requirePerm(PermissionFlagsBits.ManageRoles, 'Manage Roles') || requireBotPerm(PermissionFlagsBits.ManageRoles, 'Manage Roles');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    const roleRef = parsed.roleId || parsed.roleRef || context.state?.lastCreatedRoleId;
    const role = resolveGuildRole(guild, roleRef);
    if (!role || role.managed || (guild.members.me && role.position >= guild.members.me.roles.highest.position)) {
      return respond('Role Error', 'Role nggak valid atau lebih tinggi dari bot.', COLORS.DANGER);
    }
    if (actor.id !== guild.ownerId && role.position >= actor.roles.highest.position) {
      return respond('Role Error', 'Role setara/lebih tinggi dari role kamu.', COLORS.DANGER);
    }
    const { resolved, missing } = await resolveMemberList(guild, parsed, message);
    if (resolved.length === 0) return respond('Target Missing', missing.length ? `Member \`${missing.join(', ')}\` nggak ditemukan.` : 'Tag member yang mau dikasih/dicabut role.', COLORS.WARNING);
    const updated = [];
    for (const targetMember of resolved) {
      if (action === 'role_add') await targetMember.roles.add(role, `By ${message.author.tag}`);
      else await targetMember.roles.remove(role, `By ${message.author.tag}`);
      updated.push(`<@${targetMember.id}>`);
    }
    const lines = [`Role <@&${role.id}> ${action === 'role_add' ? 'diberikan ke' : 'dicabut dari'} ${updated.join(', ')}.`];
    if (missing.length) lines.push(`**Not found:** ${missing.map((x) => `\`${x}\``).join(', ')}`);
    return respond(action === 'role_add' ? 'Role Added' : 'Role Removed', lines.join('\n'));
  }

  // --- Member-Targeted Actions (single member, supports self/replied/snowflake/fuzzy name) ---
  const targetRef = parsed.targetUserId || parsed.targetUserRef;
  if (!targetRef) return respond('Target Missing', 'Tag member yang mau ditindak dulu ya.', COLORS.WARNING);
  const targetMember = await resolveGuildMember(guild, targetRef, message);
  if (!targetMember) return respond('Member Not Found', `Member \`${targetRef}\` nggak ditemukan di server.`, COLORS.WARNING);
  const targetId = targetMember.id;

  if (['timeout', 'untimeout', 'warn', 'warn_clear', 'kick', 'ban', 'softban', 'tempban'].includes(action)) {
    const hierarchy = checkModHierarchy(actor, targetId, targetMember, guild);
    if (!hierarchy.ok) return respond('Action Blocked', hierarchy.reason, COLORS.DANGER);
  }
  if (action === 'warn_list') {
    const deny = requirePerm(PermissionFlagsBits.ModerateMembers, 'Moderate Members');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    const list = await getWarnings(guild.id, targetId, 10);
    const body = list.length > 0 ? list.map((w, i) => `\`${i + 1}.\` ${w.reason}`).join('\n') : 'Tidak ada warning aktif.';
    return respond(`Warnings — ${targetMember.user.username}`, body, COLORS.WARNING);
  }
  if (action === 'warn_clear') {
    const deny = requirePerm(PermissionFlagsBits.ModerateMembers, 'Moderate Members');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    const removed = await clearWarnings(guild.id, targetId);
    return respond('Warnings Cleared', `Hapus \`${removed}\` warning milik <@${targetId}>.`);
  }
  if (action === 'timeout') {
    const deny = requirePerm(PermissionFlagsBits.ModerateMembers, 'Moderate Members');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    if (!targetMember.moderatable) return respond('Failed', 'Bot nggak bisa timeout member ini.', COLORS.DANGER);
    const mins = Math.min(40320, Math.max(1, Math.floor(Number(parsed.durationMinutes) || 10)));
    await targetMember.timeout(mins * 60_000, parsed.reason || `By ${message.author.tag}`);
    void logModAction(guild, { action: 'Timeout', moderator: `${message.author}`, target: `${targetMember.user.tag} (<@${targetId}>)`, targetUser: targetMember.user, duration: formatMinutesLabel(mins), reason: parsed.reason || null, color: COLORS.WARNING });
    return respond('Member Timed Out', `<@${targetId}> di-timeout selama \`${formatMinutesLabel(mins)}\`.`);
  }
  if (action === 'untimeout') {
    const deny = requirePerm(PermissionFlagsBits.ModerateMembers, 'Moderate Members');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    await targetMember.timeout(null, parsed.reason || `By ${message.author.tag}`);
    void logModAction(guild, { action: 'Untimeout', moderator: `${message.author}`, target: `${targetMember.user.tag} (<@${targetId}>)`, targetUser: targetMember.user, reason: parsed.reason || null, color: COLORS.SUCCESS });
    return respond('Timeout Removed', `Timeout untuk <@${targetId}> dicabut.`);
  }
  if (action === 'warn') {
    const deny = requirePerm(PermissionFlagsBits.ModerateMembers, 'Moderate Members');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    const reason = String(parsed.reason || 'Issued via staff command').slice(0, 300);
    await addWarning(guild.id, targetId, message.author.id, reason);
    void logModAction(guild, { action: 'Warn', moderator: `${message.author}`, target: `${targetMember.user.tag} (<@${targetId}>)`, targetUser: targetMember.user, reason, color: COLORS.WARNING });
    return respond('Member Warned', `Warning diberikan ke <@${targetId}>.\n**Reason:** ${reason}`);
  }
  if (action === 'kick') {
    const deny = requirePerm(PermissionFlagsBits.KickMembers, 'Kick Members');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    if (!targetMember.kickable) return respond('Failed', 'Bot nggak bisa kick member ini.', COLORS.DANGER);
    await targetMember.kick(parsed.reason || `By ${message.author.tag}`);
    void logModAction(guild, { action: 'Kick', moderator: `${message.author}`, target: `${targetMember.user.tag} (<@${targetId}>)`, targetUser: targetMember.user, reason: parsed.reason || null, color: COLORS.WARNING });
    return respond('Member Kicked', `<@${targetId}> berhasil di-kick dari server.`);
  }
  if (action === 'softban') {
    const deny = requirePerm(PermissionFlagsBits.BanMembers, 'Ban Members');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    if (!targetMember.bannable) return respond('Failed', 'Bot nggak bisa softban member ini.', COLORS.DANGER);
    await targetMember.ban({ reason: parsed.reason || `Softban by ${message.author.tag}`, deleteMessageSeconds: 86400 });
    await guild.members.unban(targetId, 'Softban auto-unban').catch(() => {});
    void logModAction(guild, { action: 'Softban', moderator: `${message.author}`, target: `${targetMember.user.tag} (<@${targetId}>)`, targetUser: targetMember.user, reason: parsed.reason || null, color: COLORS.WARNING });
    return respond('Member Softbanned', `<@${targetId}> di-softban (pesan 24 jam dihapus).`);
  }
  if (action === 'tempban') {
    const deny = requirePerm(PermissionFlagsBits.BanMembers, 'Ban Members');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    if (!targetMember.bannable) return respond('Failed', 'Bot nggak bisa tempban member ini.', COLORS.DANGER);
    const mins = Math.min(43200, Math.max(5, Math.floor(Number(parsed.durationMinutes) || 1440)));
    const unbanAt = new Date(Date.now() + mins * 60_000);
    await targetMember.ban({ reason: parsed.reason || `Tempban (${formatMinutesLabel(mins)}) by ${message.author.tag}` });
    await createTempBan({ guildId: guild.id, userId: targetId, moderatorId: message.author.id, reason: parsed.reason || null, unbanAt });
    void logModAction(guild, { action: 'Tempban', moderator: `${message.author}`, target: `${targetMember.user.tag} (<@${targetId}>)`, targetUser: targetMember.user, duration: formatMinutesLabel(mins), reason: parsed.reason || null, color: COLORS.DANGER });
    return respond('Member Tempbanned', `<@${targetId}> di-tempban selama \`${formatMinutesLabel(mins)}\` (auto-unban <t:${Math.floor(unbanAt.getTime() / 1000)}:R>).`);
  }
  if (action === 'ban') {
    const deny = requirePerm(PermissionFlagsBits.BanMembers, 'Ban Members');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    if (!targetMember.bannable) return respond('Failed', 'Bot nggak bisa ban member ini.', COLORS.DANGER);
    return queueConfirmation(message, {
      title: 'Confirm Permanent Ban',
      description: `Yakin mau **BAN** <@${targetId}> (\`${targetMember.user.tag}\`)?\n**Reason:** ${parsed.reason || 'No reason provided'}`,
      confirmLabel: 'Confirm Ban',
      payload: { action: 'ban', targetId, targetTag: targetMember.user.tag, reason: parsed.reason || `By ${message.author.tag}` },
    });
  }
  if (action === 'nick') {
    const deny = requirePerm(PermissionFlagsBits.ManageNicknames, 'Manage Nicknames');
    if (deny) return respond('Permission Denied', deny, COLORS.DANGER);
    const nick = String(parsed.nickname || '').trim().slice(0, 32);
    await targetMember.setNickname(nick, `By ${message.author.tag}`);
    return respond('Nickname Updated', `Nickname <@${targetId}> diubah jadi \`${nick}\`.`);
  }

  return respond('Unsupported Action', 'Perintah belum dikenali. Coba `@Bot perintah list` untuk melihat semua aksi.', COLORS.WARNING);
}

async function executeStaffPlan(message, parsed) {
  if (!Array.isArray(parsed?.steps) || parsed.steps.length <= 1) {
    const single = Array.isArray(parsed?.steps) ? parsed.steps[0] : parsed;
    return executeStaffOrder(message, single);
  }

  const state = { lastCreatedRoleId: null, lastCreatedChannelId: null };
  const summaries = [];
  const steps = parsed.steps.slice(0, 5);

  for (let i = 0; i < steps.length; i += 1) {
    const step = { ...steps[i] };
    // Never bypass 30s confirmation buttons for destructive actions
    if (['ban', 'channel_delete', 'role_delete'].includes(step.action)) {
      await executeStaffOrder(message, step, { collect: false, state });
      summaries.push(`\`${i + 1}.\` **${step.action}** — menunggu konfirmasi 30s`);
      continue;
    }
    if (!step.roleId && !step.roleRef && state.lastCreatedRoleId && ['role_add', 'role_remove', 'role_edit', 'role_align'].includes(step.action)) {
      step.roleId = state.lastCreatedRoleId;
      step.roleRef = state.lastCreatedRoleId;
    }
    if (!step.channelId && !step.channelRef && state.lastCreatedChannelId && ['channel_edit', 'lock', 'unlock', 'slowmode', 'say', 'announce', 'poll_create'].includes(step.action)) {
      step.channelId = state.lastCreatedChannelId;
      step.channelRef = state.lastCreatedChannelId;
    }
    try {
      const res = await executeStaffOrder(message, step, { collect: true, state });
      const title = res?.title || step.action;
      const body = res?.body ? String(res.body).replace(/\n/g, ' · ').slice(0, 140) : 'Done';
      summaries.push(`\`${i + 1}.\` **${title}** — ${body}`);
    } catch (err) {
      summaries.push(`\`${i + 1}.\` **${step.action} Failed** — \`${String(err.message).slice(0, 120)}\``);
    }
  }

  return message.reply(buildResultPayload(`Executed ${steps.length} Steps`, summaries.join('\n'), COLORS.BRAND, 'Staff Multi-Step Plan'));
}

async function handleStaffOrderButton(interaction) {
  const id = interaction.customId;
  if (!id.startsWith('staff_confirm:') && !id.startsWith('staff_cancel:')) return false;

  const isConfirm = id.startsWith('staff_confirm:');
  const token = id.slice(isConfirm ? 'staff_confirm:'.length : 'staff_cancel:'.length);
  const entry = pendingConfirmations.get(token);

  if (!entry || entry.expiresAt <= Date.now()) {
    pendingConfirmations.delete(token);
    await interaction.update(buildResultPayload('Expired', 'Konfirmasi sudah kedaluwarsa.', COLORS.NEUTRAL)).catch(() => {});
    return true;
  }

  if (interaction.user.id !== entry.ownerId) {
    await interaction.reply({ content: 'Hanya staff peminta yang bisa konfirmasi aksi ini.', flags: EPHEMERAL }).catch(() => {});
    return true;
  }

  pendingConfirmations.delete(token);
  if (!isConfirm) {
    await interaction.update(buildResultPayload('Cancelled', 'Aksi dibatalkan.', COLORS.NEUTRAL)).catch(() => {});
    return true;
  }

  if (entry.action === 'ban') {
    const targetMember = await interaction.guild.members.fetch(entry.targetId).catch(() => null);
    if (!targetMember?.bannable) {
      await interaction.update(buildResultPayload('Ban Failed', 'Member sudah keluar atau bot nggak bisa ban.', COLORS.DANGER)).catch(() => {});
      return true;
    }
    await targetMember.ban({ reason: entry.reason });
    void logModAction(interaction.guild, { action: 'Ban', moderator: `${interaction.user}`, target: `${entry.targetTag} (<@${entry.targetId}>)`, targetUser: targetMember.user, duration: 'Permanent', reason: entry.reason, color: COLORS.DANGER });
    await interaction.update(buildResultPayload('Member Banned', `<@${entry.targetId}> (\`${entry.targetTag}\`) berhasil di-ban.`)).catch(() => {});
    return true;
  }

  if (entry.action === 'channel_delete') {
    const ch = interaction.guild.channels.cache.get(entry.channelId);
    if (!ch) {
      await interaction.update(buildResultPayload('Delete Failed', 'Channel sudah tidak ada.', COLORS.WARNING)).catch(() => {});
      return true;
    }
    await ch.delete(`Deleted by ${interaction.user.tag}`);
    await interaction.update(buildResultPayload('Channel Deleted', `Channel \`${entry.channelName}\` berhasil dihapus.`)).catch(() => {});
    return true;
  }

  if (entry.action === 'role_delete') {
    const role = interaction.guild.roles.cache.get(entry.roleId);
    if (!role) {
      await interaction.update(buildResultPayload('Delete Failed', 'Role sudah tidak ada.', COLORS.WARNING)).catch(() => {});
      return true;
    }
    await role.delete(`Deleted by ${interaction.user.tag}`);
    await interaction.update(buildResultPayload('Role Deleted', `Role \`${entry.roleName}\` berhasil dihapus.`)).catch(() => {});
    return true;
  }

  return true;
}

module.exports = {
  buildResultPayload,
  executeStaffOrder,
  executeStaffPlan,
  handleStaffOrderButton,
};
