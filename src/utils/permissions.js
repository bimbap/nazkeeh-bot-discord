'use strict';

/**
 * Validate whether `actorMember` is permitted to moderate `targetUserId` / `targetMember`
 * according to Discord role hierarchy rules.
 */
function checkModHierarchy(actorMember, targetUserId, targetMember, guild) {
  if (!actorMember) {
    return { ok: false, reason: 'Unable to verify your permissions.' };
  }
  if (targetUserId === actorMember.id) {
    return { ok: false, reason: 'You cannot moderate yourself.' };
  }
  if (guild && targetUserId === guild.ownerId) {
    return { ok: false, reason: 'You cannot moderate the server owner.' };
  }
  if (
    guild &&
    actorMember.id !== guild.ownerId &&
    targetMember &&
    targetMember.roles?.highest &&
    actorMember.roles?.highest &&
    targetMember.roles.highest.position >= actorMember.roles.highest.position
  ) {
    return { ok: false, reason: 'Cannot moderate a member with an equal or higher role.' };
  }
  return { ok: true };
}

module.exports = {
  checkModHierarchy,
};
