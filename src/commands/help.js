'use strict';

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  PermissionFlagsBits,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
} = require('discord.js');
const { getCachedGuildSettings } = require('../social/cache');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

const PAGE_SIZE = 8;

const CATEGORIES = [
  {
    key: 'info',
    label: 'Info & Profile',
    description: 'Bot, server, profiles, roles, social & birthdays',
    requiredPerm: null,
    commands: [
      { name: 'bot', perm: null },
      { name: 'server', perm: null },
      { name: 'user', perm: null },
      { name: 'myinfo', perm: null },
      { name: 'roles', perm: null },
      { name: 'birthday', perm: null },
      { name: 'social', perm: null },
    ],
  },
  {
    key: 'music',
    label: 'Music & Voice',
    description: 'Voice playback, lyrics, search picker, queue & neural TTS',
    requiredPerm: null,
    commands: [
      { name: 'music', perm: null },
      { name: 'speak', perm: null },
    ],
  },
  {
    key: 'community',
    label: 'Community',
    description: 'Levels, polls, reports, confessions, suggestions & tags',
    requiredPerm: null,
    commands: [
      { name: 'level', perm: null },
      { name: 'poll', perm: null },
      { name: 'suggest', perm: null },
      { name: 'report', perm: null },
      { name: 'confess', perm: null },
      { name: 'remind', perm: null },
      { name: 'highlight', perm: null },
      { name: 'tag', perm: null },
      { name: 'snipe', perm: null },
    ],
  },
  {
    key: 'fun',
    label: 'Games & Fun',
    description: '9 mini-games (Trivia, T/F, Scramble, Hangman, etc.) + streaks',
    requiredPerm: null,
    commands: [
      { name: 'game', perm: null },
      { name: 'fun', perm: null },
    ],
  },
  {
    key: 'moderation',
    label: 'Moderation',
    description: 'Warnings, timeouts, tempbans, voice mod & auto-mod',
    requiredPerm: PermissionFlagsBits.ModerateMembers,
    commands: [
      { name: 'mod', perm: PermissionFlagsBits.ModerateMembers },
      { name: 'automod', perm: PermissionFlagsBits.ManageGuild },
    ],
  },
  {
    key: 'config',
    label: 'Server Config',
    description: 'Setup, auto-roles, scheduled messages, modules & giveaways',
    requiredPerm: PermissionFlagsBits.ManageGuild,
    commands: [
      { name: 'setup', perm: PermissionFlagsBits.ManageGuild },
      { name: 'logs', perm: PermissionFlagsBits.ManageGuild },
      { name: 'autorole', perm: PermissionFlagsBits.ManageGuild },
      { name: 'automessage', perm: PermissionFlagsBits.ManageGuild },
      { name: 'modules', perm: PermissionFlagsBits.ManageGuild },
      { name: 'chatter', perm: PermissionFlagsBits.ManageGuild },
      { name: 'giveaway', perm: PermissionFlagsBits.ManageGuild },
    ],
  },
];

const TEXT_COMMANDS = {
  info: [
    ['help / h', 'Open this interactive command center'],
    ['ping', 'Check bot latency and active prefix'],
    ['bot [about|stats|features]', 'Bot overview and live stats'],
    ['server / serverinfo [info|icon|roles|emojis|channels]', 'Server summary and lists'],
    ['membercount / mc', 'Total, human, and bot counts'],
    ['myinfo [overview|level|roles|permissions|warnings|media]', 'Personal dashboard'],
    ['user / userinfo [@user]', 'Inspect a member profile'],
    ['roles / selfroles', 'Browse and toggle self-assignable roles'],
    ['rep <@user>', 'Give +1 reputation (12h cooldown)'],
    ['badges [@user]', 'View earned achievement badges'],
  ],
  music: [
    ['play / p <url|query>', 'Play URL or open search picker'],
    ['join / connect', 'Join your current voice channel (ready for music & TTS)'],
    ['leave / dc / disconnect', 'Disconnect bot from voice (stops music & TTS)'],
    ['search <query>', 'Search tracks and pick from up to 25 results'],
    ['pause', 'Pause or resume playback'],
    ['skip / s', 'Skip the current track'],
    ['replay / restart / again', 'Replay current track from 0:00 (or last track if idle)'],
    ['prev / previous / back [1-10]', 'Play a previous track from session history'],
    ['stop', 'Stop playback and disconnect'],
    ['queue / q', 'View upcoming tracks'],
    ['np', 'Show currently playing track'],
    ['vol / volume [1-150]', 'Check or change volume'],
    ['shuffle', 'Shuffle upcoming queue'],
    ['loop <off|track|queue>', 'Set loop mode'],
    ['autoplay / ap [on|off]', 'Toggle related-track autoplay'],
    ['move / top <pos>', 'Move a queued track to #1'],
    ['remove / rm <pos>', 'Remove a queued track by position'],
    ['lyrics / ly [query]', 'Show lyrics for current or searched song'],
    ['speak / tts join', 'Join your VC so auto-TTS is ready in VC chat'],
    ['speak / tts <text>', 'Speak text in voice (queued if music is playing)'],
    ['speak / tts channel [#ch|auto]', 'Move auto-TTS directly to any channel or back to VC'],
    ['speak / tts unbind', 'Disable temporary/auto-VC TTS for this session'],
    ['speak / tts stop', 'Stop TTS, unbind channel, and disconnect'],
  ],
  community: [
    ['rank [@user]', 'Check XP rank card'],
    ['lb / leaderboard', 'Server XP leaderboard'],
    ['daily', 'Claim daily XP reward (+150–+750 XP, 10d streak)'],
    ['remind <1m-30d> <msg>', 'Schedule a personal reminder'],
    ['tag [name]', 'View a server snippet or list tags'],
    ['snipe', 'Show last deleted message (2m TTL)'],
    ['editsnipe', 'Show last edited message (2m TTL)'],
  ],
  fun: [
    ['afk [reason]', 'Set your AFK status'],
    ['8ball <question>', 'Ask the magic 8-ball'],
    ['flip / coinflip', 'Flip a coin'],
    ['color [hex]', 'Preview a hex color card'],
    ['game [sub]', 'Play trivia, tf, scramble, hangman, guess, wyr, ttt, c4, ms + stats/lb'],
  ],
  moderation: [
    ['purge / clear <1-100>', 'Bulk delete recent messages'],
    ['nuke [#ch] [reason]', 'Wipe and recreate channel with identical permissions'],
    ['xp <add|remove|set|reset|boost|daily-reset> ...', 'Adjust XP, start event boost, or reset daily'],
    ['warn <@user> <reason>', 'Issue a warning'],
    ['warns <@user>', 'List active warnings for a member'],
    ['timeout / mute <@user> <min> [reason]', 'Temporarily mute a member'],
    ['untimeout / unmute <@user>', 'Remove an active timeout'],
    ['kick <@user> [reason]', 'Kick a member'],
    ['ban <@user> [reason]', 'Ban a member'],
    ['softban <@user> [reason]', 'Ban & unban to purge 1d messages'],
    ['tempban <@user> <dur> [reason]', 'Temporary ban with auto-unban'],
    ['slowmode <0-21600>', 'Set channel slowmode'],
    ['lock [reason] / unlock', 'Lock or unlock a channel'],
    ['nick <@user> [nick]', 'Set or reset a nickname'],
    ['say <msg>', 'Send a plain message as the bot'],
    ['announce <title> | <msg>', 'Send a formatted announcement card'],
  ],
  config: [
    ['prefix [new]', 'View or update the server text prefix'],
    ['logs [status|set|toggle|case|cases|reason|test]', 'Server logger routes & mod cases'],
    ['@Bot perintah / tolong <aksi|list>', 'Run staff commands, games & info via natural text'],
    ['sync', 'Refresh live slash command cache from Discord API'],
  ],
};

function getVisibleCategories(memberPermissions) {
  return CATEGORIES.filter(
    (cat) => !cat.requiredPerm || Boolean(memberPermissions?.has(cat.requiredPerm))
  );
}

function getVisibleCommandsInCategory(category, memberPermissions) {
  if (!category) return [];
  return category.commands.filter(
    (entry) => !entry.perm || Boolean(memberPermissions?.has(entry.perm))
  );
}

function formatSlashMention(client, cmdName, subName = null) {
  const localJson = client?.commands?.get(cmdName)?.data?.toJSON?.();
  const hasSubs = (localJson?.options || []).some((o) => o.type === 1 || o.type === 2);
  const cached = client?.application?.commands?.cache?.find((c) => c.name === cmdName);

  if (!subName) {
    if (hasSubs || !cached?.id) return `\`/${cmdName}\``;
    return `</${cmdName}:${cached.id}>`;
  }

  if (cached?.id) {
    const cachedOpts = Array.isArray(cached.options) ? cached.options : [];
    if (subName.includes(' ')) {
      const [grpName, nestedName] = subName.split(' ');
      const grp = cachedOpts.find((o) => o.type === 2 && o.name === grpName);
      const nestedExists = grp && Array.isArray(grp.options) && grp.options.some((s) => s.name === nestedName);
      if (nestedExists || cachedOpts.length === 0) return `</${cmdName} ${subName}:${cached.id}>`;
    } else {
      const subExists = cachedOpts.length === 0 || cachedOpts.some((o) => o.name === subName);
      if (subExists) return `</${cmdName} ${subName}:${cached.id}>`;
    }
  }
  return `\`/${cmdName} ${subName}\``;
}

function paginate(items, requestedPage) {
  const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const page = Math.min(totalPages - 1, Math.max(0, Math.floor(Number(requestedPage) || 0)));
  const start = page * PAGE_SIZE;
  return {
    slice: items.slice(start, start + PAGE_SIZE),
    page,
    totalPages,
  };
}

function buildCategorySelect(visibleCategories, activeCategory, mode) {
  const select = new StringSelectMenuBuilder()
    .setCustomId(`help_cat:${mode}`)
    .setPlaceholder('Select category')
    .addOptions([
      {
        label: 'Home',
        value: 'home',
        description: 'Popular commands and quick start',
        default: activeCategory === 'home',
      },
      ...visibleCategories.map((cat) => ({
        label: cat.label.slice(0, 100),
        value: cat.key,
        description: cat.description.slice(0, 100),
        default: activeCategory === cat.key,
      })),
    ]);
  return new ActionRowBuilder().addComponents(select);
}

function expandCommandEntries(client, visibleEntries) {
  const expanded = [];
  for (const entry of visibleEntries) {
    const json = client?.commands?.get(entry.name)?.data?.toJSON?.();
    const groups = (json?.options || []).filter((o) => o.type === 2 && Array.isArray(o.options));
    if (groups.length > 0) {
      for (const grp of groups) {
        expanded.push({
          key: `${entry.name} ${grp.name}`,
          cmdName: entry.name,
          groupName: grp.name,
          description: grp.description || json.description || 'Command group',
          perm: entry.perm,
        });
      }
    } else {
      expanded.push({
        key: entry.name,
        cmdName: entry.name,
        groupName: null,
        description: json?.description || 'Command details',
        perm: entry.perm,
      });
    }
  }
  return expanded;
}

function buildCommandSelect(client, category, expandedEntries, activeKey) {
  const options = expandedEntries.slice(0, 25).map((entry) => ({
    label: `/${entry.key}`.slice(0, 100),
    value: entry.key,
    description: entry.description.slice(0, 100),
    default: activeKey === entry.key,
  }));
  if (options.length === 0) return null;

  const select = new StringSelectMenuBuilder()
    .setCustomId(`help_cmd:${category.key}`)
    .setPlaceholder('Select command')
    .addOptions(options);
  return new ActionRowBuilder().addComponents(select);
}

function buildControlRow({ mode, category, command, page, totalPages }) {
  const cmdKey = command || 'none';
  const buttons = [
    new ButtonBuilder()
      .setCustomId(`help_mode:slash:${category}:${cmdKey}`)
      .setLabel('Slash')
      .setStyle(mode === 'slash' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`help_mode:text:${category}:${cmdKey}`)
      .setLabel('Text')
      .setStyle(mode === 'text' ? ButtonStyle.Primary : ButtonStyle.Secondary),
  ];

  if (totalPages > 1) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(`help_page:${mode}:${category}:${cmdKey}:${Math.max(0, page - 1)}`)
        .setLabel('Prev')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page <= 0),
      new ButtonBuilder()
        .setCustomId('help_page_ind')
        .setLabel(`${page + 1}/${totalPages}`)
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true),
      new ButtonBuilder()
        .setCustomId(`help_page:${mode}:${category}:${cmdKey}:${Math.min(totalPages - 1, page + 1)}`)
        .setLabel('Next')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page >= totalPages - 1)
    );
  }

  return new ActionRowBuilder().addComponents(buttons);
}

function buildHelpPayload(
  client,
  {
    mode = 'slash',
    category = 'home',
    command = null,
    page = 0,
    memberPermissions = null,
    prefix = 'n!',
    ephemeral = false,
  } = {}
) {
  const safeMode = mode === 'text' ? 'text' : 'slash';
  const visibleCats = getVisibleCategories(memberPermissions);
  const catMap = new Map(visibleCats.map((c) => [c.key, c]));

  // Resolve command/group key -> owning category if caller passed only command/group name
  let resolvedCatKey = category;
  let resolvedCmdKey = command && command !== 'none' ? String(command).trim() : null;
  if (resolvedCmdKey && !catMap.has(resolvedCatKey)) {
    const baseCmdName = resolvedCmdKey.split(' ')[0];
    const owner = visibleCats.find((c) =>
      getVisibleCommandsInCategory(c, memberPermissions).some((e) => e.name === baseCmdName)
    );
    if (owner) resolvedCatKey = owner.key;
    else resolvedCmdKey = null;
  }

  const activeCat = catMap.get(resolvedCatKey) || null;
  const safeCatKey = activeCat ? activeCat.key : 'home';

  const visibleCmdEntries = activeCat
    ? getVisibleCommandsInCategory(activeCat, memberPermissions)
    : [];
  const expandedEntries = activeCat ? expandCommandEntries(client, visibleCmdEntries) : [];
  if (
    resolvedCmdKey &&
    !expandedEntries.some((e) => e.key === resolvedCmdKey) &&
    !visibleCmdEntries.some((e) => e.name === resolvedCmdKey)
  ) {
    resolvedCmdKey = null;
  }

  let header = '## Nazkeeh Guard — Help';
  let sections = [];
  let footer = safeMode === 'slash' ? 'Click a slash command to run it.' : `Prefix: ${prefix}`;
  let pg = { page: 0, totalPages: 1 };
  const actionRows = [];

  if (!activeCat) {
    // HOME VIEW
    if (safeMode === 'text') {
      const catLines = visibleCats.map((c) => {
        const list = (TEXT_COMMANDS[c.key] || []).slice(0, 3).map(([cmd]) => `\`${prefix}${cmd.split(' ')[0]}\``).join(' · ');
        return `**${c.label}** — ${list || `\`${prefix}help\``}`;
      });
      sections = [
        `Browse categories below or switch to **Slash** for clickable commands.\nActive prefix: \`${prefix}\``,
        catLines.join('\n'),
      ];
    } else {
      const popular = [
        `${formatSlashMention(client, 'music', 'play')} — Play music & search picker`,
        `${formatSlashMention(client, 'speak', 'join')} — Join VC for auto-TTS & voice speech`,
        `${formatSlashMention(client, 'myinfo')} — Personal dashboard`,
        `${formatSlashMention(client, 'level')} — Rank, leaderboard & daily XP`,
        `${formatSlashMention(client, 'game', 'trivia')} — Trivia, True/False, Scramble & streaks`,
        `${formatSlashMention(client, 'snipe')} — Recent deleted/edited message`,
      ];
      const catOverview = visibleCats.map((c) => `**${c.label}** — ${c.description}`);
      sections = [
        `**Popular**\n${popular.join('\n')}`,
        `**Categories**\n${catOverview.join('\n')}`,
      ];
    }
    actionRows.push(buildCategorySelect(visibleCats, 'home', safeMode));
  } else if (safeMode === 'text') {
    const items = TEXT_COMMANDS[activeCat.key] || [];
    pg = paginate(items, page);
    header = `## ${activeCat.label} · Text`;
    const body = pg.slice.length > 0
      ? pg.slice.map(([usage, desc]) => `\`${prefix}${usage}\` — ${desc}`).join('\n')
      : 'No text prefix commands in this category. Switch to **Slash**.';
    sections = [activeCat.description, body];
    footer = `Prefix: ${prefix}${pg.totalPages > 1 ? ` · Page ${pg.page + 1}/${pg.totalPages}` : ''}`;
    actionRows.push(buildCategorySelect(visibleCats, safeCatKey, safeMode));
  } else if (resolvedCmdKey) {
    // SLASH COMMAND OR GROUP DETAIL VIEW (paginated subcommands or choices)
    const [baseName, groupFilter] = resolvedCmdKey.split(' ');
    const cmdObj = client.commands.get(baseName);
    const json = cmdObj?.data?.toJSON?.() || { name: baseName, description: '', options: [] };
    const opts = json.options || [];
    const matchedGroup = groupFilter
      ? opts.find((o) => o.type === 2 && o.name === groupFilter && Array.isArray(o.options))
      : null;

    const subs = [];
    if (matchedGroup) {
      for (const nested of matchedGroup.options) {
        if (nested.type === 1) {
          subs.push({ name: `${matchedGroup.name} ${nested.name}`, description: nested.description });
        }
      }
    } else {
      for (const o of opts) {
        if (o.type === 1) {
          subs.push({ name: o.name, description: o.description });
        } else if (o.type === 2 && Array.isArray(o.options)) {
          for (const nested of o.options) {
            if (nested.type === 1) {
              subs.push({ name: `${o.name} ${nested.name}`, description: nested.description });
            }
          }
        }
      }
    }
    const choiceOpt = !matchedGroup
      ? opts.find((o) => o.type === 3 && Array.isArray(o.choices) && o.choices.length > 0)
      : null;

    let items = [];
    let listTitle = 'Usage';
    if (subs.length > 0) {
      listTitle = 'Subcommands';
      items = subs.map((o) => `${formatSlashMention(client, json.name, o.name)} ${o.description}`);
    } else if (choiceOpt) {
      listTitle = 'Options';
      items = choiceOpt.choices.map((c) => `${formatSlashMention(client, json.name)} \`${choiceOpt.name}:${c.value}\` — ${c.name}`);
    } else {
      items = [`${formatSlashMention(client, json.name)} ${json.description}`];
    }

    pg = paginate(items, page);
    header = matchedGroup ? `## /${json.name} ${matchedGroup.name}` : `## /${json.name}`;
    sections = [
      (matchedGroup ? matchedGroup.description : json.description) || activeCat.description,
      `**${listTitle}**\n${pg.slice.join('\n')}`,
    ];
    footer = `Click a slash command to run it.${pg.totalPages > 1 ? ` · Page ${pg.page + 1}/${pg.totalPages}` : ''}`;
    actionRows.push(buildCategorySelect(visibleCats, safeCatKey, safeMode));
    const cmdRow = buildCommandSelect(client, activeCat, expandedEntries, resolvedCmdKey);
    if (cmdRow) actionRows.push(cmdRow);
  } else {
    // SLASH CATEGORY OVERVIEW (expands subcommand groups as individual entries)
    const items = expandedEntries.map((entry) =>
      entry.groupName
        ? `\`/${entry.key}\` ${entry.description}`
        : `${formatSlashMention(client, entry.cmdName)} ${entry.description}`
    );
    pg = paginate(items, page);
    header = `## ${activeCat.label}`;
    sections = [
      activeCat.description,
      `**Commands**\n${pg.slice.join('\n')}`,
    ];
    footer = `Pick a command below for subcommands.${pg.totalPages > 1 ? ` · Page ${pg.page + 1}/${pg.totalPages}` : ''}`;
    actionRows.push(buildCategorySelect(visibleCats, safeCatKey, safeMode));
    const cmdRow = buildCommandSelect(client, activeCat, expandedEntries, null);
    if (cmdRow) actionRows.push(cmdRow);
  }

  actionRows.push(
    buildControlRow({
      mode: safeMode,
      category: safeCatKey,
      command: resolvedCmdKey,
      page: pg.page,
      totalPages: pg.totalPages,
    })
  );

  const container = buildContainer({
    color: COLORS.BRAND,
    header,
    thumbnailUrl: !activeCat ? client.user?.displayAvatarURL({ size: 256 }) : undefined,
    sections,
    footer,
  });

  return v2Payload({ container, actionRows, ephemeral });
}

function buildHelpMenu(active = 'home', memberPermissions = null, mode = 'slash') {
  return buildCategorySelect(getVisibleCategories(memberPermissions), active, mode);
}

module.exports = {
  CATEGORIES,
  PAGE_SIZE,
  getVisibleCategories,
  formatSlashMention,
  buildHelpPayload,
  buildHelpMenu,
  data: new SlashCommandBuilder()
    .setName('help')
    .setDescription('Interactive command guide organized by category.')
    .addStringOption((opt) =>
      opt
        .setName('command')
        .setDescription('Jump straight to a command')
        .setAutocomplete(true)
    ),

  async autocomplete(interaction) {
    const focused = String(interaction.options.getFocused() || '').toLowerCase();
    const visibleCats = getVisibleCategories(interaction.memberPermissions);
    const results = [];
    for (const cat of visibleCats) {
      const entries = expandCommandEntries(
        interaction.client,
        getVisibleCommandsInCategory(cat, interaction.memberPermissions)
      );
      for (const entry of entries) {
        if (
          !entry.key.toLowerCase().includes(focused) &&
          !entry.description.toLowerCase().includes(focused) &&
          !cat.label.toLowerCase().includes(focused)
        ) {
          continue;
        }
        results.push({
          name: `/${entry.key} — ${cat.label}`.slice(0, 100),
          value: entry.key,
        });
        if (results.length >= 25) break;
      }
      if (results.length >= 25) break;
    }
    await interaction.respond(results).catch(() => {});
  },

  async execute(interaction) {
    const settings = await getCachedGuildSettings(interaction.guildId).catch(() => null);
    const prefix = settings?.command_prefix || 'n!';
    const requested = interaction.options.getString('command') || null;
    await interaction.reply(
      buildHelpPayload(interaction.client, {
        mode: 'slash',
        category: 'home',
        command: requested,
        page: 0,
        memberPermissions: interaction.memberPermissions,
        prefix,
        ephemeral: true,
      })
    );
  },
};
