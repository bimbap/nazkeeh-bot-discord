'use strict';

const { ChannelType, PermissionFlagsBits } = require('discord.js');
const { COLORS } = require('../../../ui/v2');
const { buildNukeConfirmPayload, validateNukeTarget } = require('../../channelNuke');
const { parseColorHex, resolveGuildChannel, resolveGuildRole } = require('../parser');
const {
  listCategoryNames,
  mapPermissionOverwrites,
  normalizeChannelType,
  queueConfirmation,
  resolveMemberList,
} = require('./shared');

async function executeChannelRoleAction({
  message,
  guild,
  actor,
  action,
  parsed,
  context,
  requirePerm,
  requireBotPerm,
  respond,
}) {
  if (action === 'channel_nuke') {
    const targetCh = resolveGuildChannel(guild, parsed.channelRef || message.channel.id, null, { message });
    const check = validateNukeTarget(guild, targetCh, actor);
    if (!check.ok) return { handled: true, result: respond('Nuke Blocked', check.error, COLORS.DANGER) };
    return {
      handled: true,
      result: message.reply(
        buildNukeConfirmPayload({
          guild,
          channel: targetCh,
          ownerId: message.author.id,
          reason: parsed.reason || 'Channel nuke',
          ephemeral: false,
        })
      ),
    };
  }

  if (action === 'category_clone') {
    const deny = requirePerm(PermissionFlagsBits.ManageChannels, 'Manage Channels')
      || requireBotPerm(PermissionFlagsBits.ManageChannels, 'Manage Channels');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const sourceCat = resolveGuildChannel(guild, parsed.categoryRef, [ChannelType.GuildCategory], { message });
    if (!sourceCat || sourceCat.type !== ChannelType.GuildCategory) {
      const available = listCategoryNames(guild, 6);
      const hint = available ? `\n**Kategori tersedia:** ${available}` : '';
      return { handled: true, result: respond('Category Not Found', `Kategori \`${parsed.categoryRef || ''}\` nggak ditemukan.${hint}`, COLORS.WARNING) };
    }
    const childCount = [...guild.channels.cache.values()].filter((c) => c.parentId === sourceCat.id && c.type !== ChannelType.GuildCategory).length;
    return {
      handled: true,
      result: queueConfirmation(message, {
        title: 'Confirm Category Clone',
        description: `Yakin mau **CLONE** kategori **${sourceCat.name}** beserta \`${Math.min(childCount, 25)}\` channel & permission-nya${parsed.newName ? ` sebagai \`${parsed.newName}\`` : ''}?`,
        confirmLabel: 'Confirm Clone',
        payload: {
          action: 'category_clone',
          categoryId: sourceCat.id,
          categoryName: sourceCat.name,
          newName: parsed.newName || null,
        },
      }),
    };
  }

  if (action === 'channel_clone') {
    const deny = requirePerm(PermissionFlagsBits.ManageChannels, 'Manage Channels')
      || requireBotPerm(PermissionFlagsBits.ManageChannels, 'Manage Channels');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const sourceCh = resolveGuildChannel(guild, parsed.channelRef || message.channel.id, null, { message });
    if (!sourceCh) return { handled: true, result: respond('Channel Not Found', 'Channel yang mau di-clone nggak ditemukan.', COLORS.WARNING) };
    if (sourceCh.type === ChannelType.GuildCategory) {
      const childCount = [...guild.channels.cache.values()].filter((c) => c.parentId === sourceCh.id && c.type !== ChannelType.GuildCategory).length;
      return {
        handled: true,
        result: queueConfirmation(message, {
          title: 'Confirm Category Clone',
          description: `Yakin mau **CLONE** kategori **${sourceCh.name}** beserta \`${Math.min(childCount, 25)}\` channel & permission-nya${parsed.newName ? ` sebagai \`${parsed.newName}\`` : ''}?`,
          confirmLabel: 'Confirm Clone',
          payload: {
            action: 'category_clone',
            categoryId: sourceCh.id,
            categoryName: sourceCh.name,
            newName: parsed.newName || null,
          },
        }),
      };
    }
    if (!sourceCh.clone) return { handled: true, result: respond('Channel Not Found', 'Channel ini nggak bisa di-clone.', COLORS.WARNING) };
    const cloned = await sourceCh.clone({
      name: parsed.newName ? String(parsed.newName).slice(0, 95) : undefined,
      reason: `Cloned by ${message.author.tag}`,
    });
    if (context.state) context.state.lastCreatedChannelId = cloned.id;
    return { handled: true, result: respond('Channel Cloned', `Channel <#${cloned.id}> (\`${cloned.name}\`) berhasil di-clone dari <#${sourceCh.id}>.`) };
  }

  if (action === 'channel_create') {
    const deny = requirePerm(PermissionFlagsBits.ManageChannels, 'Manage Channels')
      || requireBotPerm(PermissionFlagsBits.ManageChannels, 'Manage Channels');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const type = normalizeChannelType(parsed.channelType);
    const parentCandidate = type !== ChannelType.GuildCategory && parsed.parentRef
      ? resolveGuildChannel(guild, parsed.parentRef, [ChannelType.GuildCategory], { message })
      : null;
    const parent = parentCandidate?.type === ChannelType.GuildCategory ? parentCandidate : null;
    const rawName = String(parsed.name || '').trim().slice(0, 95);
    const name = type === ChannelType.GuildText || type === ChannelType.GuildAnnouncement
      ? rawName.toLowerCase().replace(/\s+/g, '-')
      : rawName;
    if (!name) return { handled: true, result: respond('Invalid Name', 'Nama channel nggak boleh kosong.', COLORS.WARNING) };

    let permissionOverwrites;
    let clonedFrom = null;
    if (parsed.clonePermissionsFromRef) {
      const sourceCh = resolveGuildChannel(guild, parsed.clonePermissionsFromRef, null, { message });
      if (sourceCh?.permissionOverwrites?.cache) {
        permissionOverwrites = mapPermissionOverwrites(sourceCh);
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
    return { handled: true, result: respond('Channel Created', `Channel <#${created.id}> (\`${created.name}\`) berhasil dibuat${parentNote}${cloneNote}.${parentMissNote}`) };
  }

  if (action === 'channel_edit') {
    const deny = requirePerm(PermissionFlagsBits.ManageChannels, 'Manage Channels')
      || requireBotPerm(PermissionFlagsBits.ManageChannels, 'Manage Channels');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const ch = resolveGuildChannel(guild, parsed.channelRef || message.channel.id, null, { message });
    if (!ch) return { handled: true, result: respond('Channel Not Found', 'Channel nggak ditemukan.', COLORS.WARNING) };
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
    if (parsed.clonePermissionsFromRef && ch.permissionOverwrites?.set) {
      const sourceCh = resolveGuildChannel(guild, parsed.clonePermissionsFromRef, null, { message });
      if (sourceCh?.permissionOverwrites?.cache) {
        await ch.permissionOverwrites.set(mapPermissionOverwrites(sourceCh), `Permissions cloned by ${message.author.tag}`);
        changes.push(`Akses disalin dari <#${sourceCh.id}>`);
      }
    }
    if (changes.length === 0) return { handled: true, result: respond('Nothing To Edit', 'Sebut perubahan channel (nama/topik/slowmode/limit/kategori/akses).', COLORS.WARNING) };
    if (Object.keys(patch).length > 0) await ch.edit(patch, `Edited by ${message.author.tag}`);
    return { handled: true, result: respond('Channel Updated', `Channel <#${ch.id}>:\n• ${changes.join('\n• ')}`) };
  }

  if (action === 'channel_delete') {
    const deny = requirePerm(PermissionFlagsBits.ManageChannels, 'Manage Channels')
      || requireBotPerm(PermissionFlagsBits.ManageChannels, 'Manage Channels');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const ch = resolveGuildChannel(guild, parsed.channelRef, null, { message });
    if (!ch) return { handled: true, result: respond('Channel Not Found', 'Channel yang mau dihapus nggak ditemukan.', COLORS.WARNING) };
    return {
      handled: true,
      result: queueConfirmation(message, {
        title: 'Confirm Delete Channel',
        description: `Yakin mau **HAPUS PERMANEN** channel <#${ch.id}> (\`${ch.name}\`)?`,
        confirmLabel: 'Confirm Delete',
        payload: { action: 'channel_delete', channelId: ch.id, channelName: ch.name },
      }),
    };
  }

  if (action === 'role_create') {
    const deny = requirePerm(PermissionFlagsBits.ManageRoles, 'Manage Roles')
      || requireBotPerm(PermissionFlagsBits.ManageRoles, 'Manage Roles');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const name = String(parsed.name || '').trim().slice(0, 90);
    if (!name) return { handled: true, result: respond('Invalid Name', 'Nama role nggak boleh kosong.', COLORS.WARNING) };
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
    return { handled: true, result: respond('Role Created', `Role <@&${created.id}> (\`${created.name}\`) berhasil dibuat${color ? ` · Color \`${color}\`` : ''}${parsed.hoist ? ' · Hoisted' : ''}.`) };
  }

  if (action === 'role_edit') {
    const deny = requirePerm(PermissionFlagsBits.ManageRoles, 'Manage Roles')
      || requireBotPerm(PermissionFlagsBits.ManageRoles, 'Manage Roles');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const role = resolveGuildRole(guild, parsed.roleRef);
    if (!role || role.managed || (guild.members.me && role.position >= guild.members.me.roles.highest.position)) {
      return { handled: true, result: respond('Role Error', 'Role nggak ditemukan atau lebih tinggi dari bot.', COLORS.DANGER) };
    }
    if (actor.id !== guild.ownerId && role.position >= actor.roles.highest.position) {
      return { handled: true, result: respond('Role Error', 'Role setara/lebih tinggi dari role kamu.', COLORS.DANGER) };
    }
    const patch = {};
    const changes = [];
    if (parsed.newName) { patch.name = String(parsed.newName).slice(0, 90); changes.push(`Name → \`${patch.name}\``); }
    const color = parseColorHex(parsed.color);
    if (color) { patch.color = color; changes.push(`Color → \`${color}\``); }
    if (typeof parsed.hoist === 'boolean') { patch.hoist = parsed.hoist; changes.push(`Hoist → \`${parsed.hoist}\``); }
    if (typeof parsed.mentionable === 'boolean') { patch.mentionable = parsed.mentionable; changes.push(`Mentionable → \`${parsed.mentionable}\``); }
    if (changes.length === 0) return { handled: true, result: respond('Nothing To Edit', 'Sebut perubahan role (nama/warna/hoist/mentionable).', COLORS.WARNING) };
    await role.edit(patch, `Edited by ${message.author.tag}`);
    return { handled: true, result: respond('Role Updated', `Role <@&${role.id}>:\n• ${changes.join('\n• ')}`) };
  }

  if (action === 'role_align') {
    const deny = requirePerm(PermissionFlagsBits.ManageRoles, 'Manage Roles')
      || requireBotPerm(PermissionFlagsBits.ManageRoles, 'Manage Roles');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const role = resolveGuildRole(guild, parsed.roleRef);
    const anchor = resolveGuildRole(guild, parsed.anchorRef);
    if (!role || !anchor || role.id === anchor.id) {
      return { handled: true, result: respond('Role Not Found', 'Pastikan role target dan role patokan valid & berbeda.', COLORS.WARNING) };
    }
    if (role.managed || (guild.members.me && role.position >= guild.members.me.roles.highest.position)) {
      return { handled: true, result: respond('Role Error', 'Role target lebih tinggi dari bot atau dikelola integrasi.', COLORS.DANGER) };
    }
    if (actor.id !== guild.ownerId && role.position >= actor.roles.highest.position) {
      return { handled: true, result: respond('Role Error', 'Role setara/lebih tinggi dari role kamu.', COLORS.DANGER) };
    }
    const above = parsed.position === 'above';
    let targetPos = above ? anchor.position + 1 : Math.max(1, anchor.position);
    const maxBotPos = guild.members.me ? Math.max(1, guild.members.me.roles.highest.position - 1) : targetPos;
    const maxActorPos = actor.id === guild.ownerId ? maxBotPos : Math.max(1, actor.roles.highest.position - 1);
    targetPos = Math.min(targetPos, maxBotPos, maxActorPos);
    await role.setPosition(targetPos, { reason: `Aligned by ${message.author.tag}` });
    return { handled: true, result: respond('Role Aligned', `Role <@&${role.id}> dipindahkan **${above ? 'di atas' : 'di bawah'}** <@&${anchor.id}> (pos \`${targetPos}\`).`) };
  }

  if (action === 'role_delete') {
    const deny = requirePerm(PermissionFlagsBits.ManageRoles, 'Manage Roles')
      || requireBotPerm(PermissionFlagsBits.ManageRoles, 'Manage Roles');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const role = resolveGuildRole(guild, parsed.roleRef);
    if (!role || role.managed || (guild.members.me && role.position >= guild.members.me.roles.highest.position)) {
      return { handled: true, result: respond('Role Error', 'Role nggak valid atau lebih tinggi dari bot.', COLORS.DANGER) };
    }
    if (actor.id !== guild.ownerId && role.position >= actor.roles.highest.position) {
      return { handled: true, result: respond('Role Error', 'Role setara/lebih tinggi dari role kamu.', COLORS.DANGER) };
    }
    return {
      handled: true,
      result: queueConfirmation(message, {
        title: 'Confirm Delete Role',
        description: `Yakin mau **HAPUS PERMANEN** role <@&${role.id}> (\`${role.name}\`)?`,
        confirmLabel: 'Confirm Delete',
        payload: { action: 'role_delete', roleId: role.id, roleName: role.name },
      }),
    };
  }

  if (action === 'role_add' || action === 'role_remove') {
    const deny = requirePerm(PermissionFlagsBits.ManageRoles, 'Manage Roles')
      || requireBotPerm(PermissionFlagsBits.ManageRoles, 'Manage Roles');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const roleRef = parsed.roleId || parsed.roleRef || context.state?.lastCreatedRoleId;
    const role = resolveGuildRole(guild, roleRef);
    if (!role || role.managed || (guild.members.me && role.position >= guild.members.me.roles.highest.position)) {
      return { handled: true, result: respond('Role Error', 'Role nggak valid atau lebih tinggi dari bot.', COLORS.DANGER) };
    }
    if (actor.id !== guild.ownerId && role.position >= actor.roles.highest.position) {
      return { handled: true, result: respond('Role Error', 'Role setara/lebih tinggi dari role kamu.', COLORS.DANGER) };
    }
    const { resolved, missing } = await resolveMemberList(guild, parsed, message);
    if (resolved.length === 0) return { handled: true, result: respond('Target Missing', missing.length ? `Member \`${missing.join(', ')}\` nggak ditemukan.` : 'Tag member yang mau dikasih/dicabut role.', COLORS.WARNING) };
    const updated = [];
    for (const targetMember of resolved) {
      if (action === 'role_add') await targetMember.roles.add(role, `By ${message.author.tag}`);
      else await targetMember.roles.remove(role, `By ${message.author.tag}`);
      updated.push(`<@${targetMember.id}>`);
    }
    const lines = [`Role <@&${role.id}> ${action === 'role_add' ? 'diberikan ke' : 'dicabut dari'} ${updated.join(', ')}.`];
    if (missing.length) lines.push(`**Not found:** ${missing.map((x) => `\`${x}\``).join(', ')}`);
    return { handled: true, result: respond(action === 'role_add' ? 'Role Added' : 'Role Removed', lines.join('\n')) };
  }

  return { handled: false };
}

module.exports = {
  executeChannelRoleAction,
};
