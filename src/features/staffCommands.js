'use strict';

const { config } = require('../config');
const { COLORS } = require('../ui/v2');
const {
  SUPPORTED_STAFF_ACTIONS,
  hasStaffActionHint,
  isAiActionPlausible,
  isExplicitStaffTrigger,
  isSoftStaffTrigger,
  isStaffMember,
  isStaffOrderTrigger,
  levenshtein,
  normalizeSearchName,
  parseColorHex,
  parseNaturalDurationMinutes,
  parseNaturalDurationSeconds,
  parseStaffOrderLocal,
  parseStaffPlanLocal,
  parseStaffOrderWithAi,
  resolveGuildChannel,
  resolveGuildMember,
  resolveGuildRole,
} = require('./staff/parser');
const {
  buildResultPayload,
  executeStaffOrder,
  executeStaffPlan,
  handleStaffOrderButton,
} = require('./staff/executors');

async function handleStaffOrderMessage(message, stripped = null) {
  const explicit = isExplicitStaffTrigger(stripped || message.content);
  if (!isStaffMember(message.member)) {
    if (!explicit) return false;
    await message.reply({
      content: 'Fitur `@Bot perintah` / `@Bot tolong` khusus buat staff server ya',
      allowedMentions: { parse: [], repliedUser: true },
    }).catch(() => {});
    return true;
  }

  let parsed = parseStaffPlanLocal(message.content, message);
  const canCallAi = explicit || hasStaffActionHint(stripped || message.content);
  if (!parsed && config.geminiApiKey && canCallAi) {
    await message.channel.sendTyping().catch(() => {});
    parsed = await parseStaffOrderWithAi(message.content, message);
  }

  if (!parsed) {
    if (!explicit) return false;
    await message.reply(
      buildResultPayload(
        'Perintah Belum Jelas',
        'Kirim `@Bot perintah list` untuk lihat semua aksi, atau contoh:\n• `@Bot tolong tarik gua ke event`\n• `@Bot perintah buat role VIP warna emas hoist`\n• `@Bot perintah align role @VIP di atas @Member`\n• `@Bot tolong buat channel voice Mabar`\n• `@Bot perintah tempban @user 1 hari alasan raid`',
        COLORS.WARNING
      )
    ).catch(() => {});
    return true;
  }

  try {
    await executeStaffPlan(message, parsed);
  } catch (error) {
    console.error('[staffCommands]', error.message);
    await message.reply(
      buildResultPayload('Command Failed', `Gagal eksekusi: \`${String(error.message).slice(0, 200)}\``, COLORS.DANGER)
    ).catch(() => {});
  }

  return true;
}

module.exports = {
  SUPPORTED_STAFF_ACTIONS,
  isExplicitStaffTrigger,
  isSoftStaffTrigger,
  isStaffOrderTrigger,
  hasStaffActionHint,
  isAiActionPlausible,
  isStaffMember,
  normalizeSearchName,
  levenshtein,
  parseColorHex,
  parseNaturalDurationSeconds,
  parseNaturalDurationMinutes,
  parseStaffOrderLocal,
  parseStaffPlanLocal,
  resolveGuildChannel,
  resolveGuildMember,
  resolveGuildRole,
  executeStaffOrder,
  executeStaffPlan,
  handleStaffOrderMessage,
  handleStaffOrderButton,
};
