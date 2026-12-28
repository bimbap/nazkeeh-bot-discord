'use strict';

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  SlashCommandBuilder,
} = require('discord.js');
const { setAfk } = require('../db/repository');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

const EIGHT_BALL_ANSWERS = [
  'Yes.',
  'Definitely.',
  'Most likely.',
  'Outlook good.',
  'Ask again later.',
  'Unclear right now.',
  'Unlikely.',
  'No.',
  'Probably not.',
];

function buildRpsRow(ownerId, disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`rps_play:rock:${ownerId}`)
      .setLabel('Rock')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`rps_play:paper:${ownerId}`)
      .setLabel('Paper')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`rps_play:scissors:${ownerId}`)
      .setLabel('Scissors')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled)
  );
}

function buildColorContainer(hexInput) {
  let hex = hexInput ? String(hexInput).trim().replace(/^#/, '') : '';
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) {
    hex = Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0');
  }
  const intVal = Number.parseInt(hex, 16);
  const r = (intVal >> 16) & 255;
  const g = (intVal >> 8) & 255;
  const b = intVal & 255;
  return buildContainer({
    color: intVal,
    header: `## #${hex.toUpperCase()}`,
    sections: [`**RGB** \`${r}, ${g}, ${b}\` · **Int** \`${intVal}\``],
  });
}

module.exports = {
  EIGHT_BALL_ANSWERS,
  buildRpsRow,
  buildColorContainer,
  data: new SlashCommandBuilder()
    .setName('fun')
    .setDescription('AFK status, memes, 8-ball, coin flip, RPS, and colors.')
    .addSubcommand((sub) =>
      sub
        .setName('afk')
        .setDescription('Set your AFK status.')
        .addStringOption((opt) => opt.setName('reason').setDescription('AFK reason.'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('gun')
        .setDescription('Apply the gun meme overlay to an avatar.')
        .addUserOption((opt) => opt.setName('user').setDescription('Target member.'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('8ball')
        .setDescription('Ask the magic 8-Ball a question.')
        .addStringOption((opt) =>
          opt
            .setName('question')
            .setDescription('Question to ask the 8-Ball.')
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub.setName('flip').setDescription('Flip a coin.')
    )
    .addSubcommand((sub) =>
      sub.setName('rps').setDescription('Play Rock Paper Scissors against the bot.')
    )
    .addSubcommand((sub) =>
      sub
        .setName('color')
        .setDescription('Preview a hex color or generate a random one.')
        .addStringOption((opt) =>
          opt.setName('hex').setDescription('Hex color code (leave blank for random).')
        )
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();

    if (sub === 'afk') {
      const reason = interaction.options.getString('reason') || 'AFK';
      const saved = await setAfk(interaction.guildId, interaction.user.id, reason);
      await interaction.reply({
        content: `AFK set: **${saved.reason}**`,
        allowedMentions: { parse: [] },
      });
      return;
    }

    if (sub === '8ball') {
      const question = interaction.options.getString('question');
      if (!question || !question.trim()) {
        await interaction.reply({ content: 'Provide a `question` for 8-Ball.', flags: EPHEMERAL });
        return;
      }
      const answer = EIGHT_BALL_ANSWERS[Math.floor(Math.random() * EIGHT_BALL_ANSWERS.length)];
      const container = buildContainer({
        color: COLORS.BRAND,
        header: '## 8-Ball',
        sections: [`**Q** ${question.slice(0, 200)}\n**A** ${answer}`],
      });
      await interaction.reply({
        ...v2Payload({ container }),
        allowedMentions: { parse: [] },
      });
      return;
    }

    if (sub === 'flip') {
      const result = Math.random() < 0.5 ? 'Heads' : 'Tails';
      const container = buildContainer({
        color: COLORS.GOLD,
        header: `## ${result}`,
      });
      await interaction.reply(v2Payload({ container }));
      return;
    }

    if (sub === 'rps') {
      const container = buildContainer({
        color: COLORS.BRAND,
        header: '## Rock Paper Scissors',
        sections: ['Pick your move below.'],
      });
      await interaction.reply(v2Payload({ container, actionRows: [buildRpsRow(interaction.user.id, false)] }));
      return;
    }

    if (sub === 'color') {
      const hex = interaction.options.getString('hex');
      await interaction.reply(v2Payload({ container: buildColorContainer(hex) }));
      return;
    }

    const target = interaction.options.getUser('user') || interaction.user;
    const avatarUrl = target.displayAvatarURL({ extension: 'png', size: 512 });
    const memeUrl = `https://api.popcat.xyz/gun?image=${encodeURIComponent(avatarUrl)}`;

    const container = buildContainer({
      color: COLORS.WARNING,
      header: `## ${target.username}`,
      mediaUrl: memeUrl,
    });
    await interaction.reply(v2Payload({ container }));
  },
};
