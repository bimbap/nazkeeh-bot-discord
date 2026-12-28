'use strict';

const { getCachedGuildSettings } = require('../social/cache');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

/**
 * Send a concise minimalist moderation audit entry to the configured audit_log_channel_id.
 * Fails silently so moderation actions never fail due to logging issues.
 */
async function logModAction(guild, { action, moderator, target, detail, reason, color = COLORS.NEUTRAL } = {}) {
  if (!guild) return;
  try {
    const settings = await getCachedGuildSettings(guild.id);
    if (!settings?.audit_log_channel_id) return;

    const logChannel = guild.channels.cache.get(settings.audit_log_channel_id);
    if (!logChannel || !logChannel.isTextBased()) return;

    const lines = [];
    if (moderator) lines.push(`**Mod** ${moderator}`);
    if (target) lines.push(`**Target** ${target}`);
    if (detail) lines.push(`**Detail** ${detail}`);
    if (reason) lines.push(`**Reason** ${String(reason).slice(0, 500)}`);

    const container = buildContainer({
      color,
      header: `## Mod · ${action}`,
      sections: lines.length > 0 ? [lines.join('\n')] : [],
      footer: 'Audit Log',
    });

    await logChannel.send(v2Payload({ container })).catch(() => {});
  } catch (error) {
    console.error('[audit:modAction]', error.message);
  }
}

module.exports = {
  logModAction,
};
