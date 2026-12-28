'use strict';

const { Connectors, Constants, Shoukaku } = require('shoukaku');
const { config } = require('../config');

let shoukaku = null;

function initLavalink(client) {
  if (!config.lavalink?.enabled || shoukaku) return shoukaku;

  const nodes = [
    {
      name: 'local-lavalink',
      url: `${config.lavalink.host}:${config.lavalink.port}`,
      auth: config.lavalink.password,
      secure: Boolean(config.lavalink.secure),
    },
  ];

  shoukaku = new Shoukaku(new Connectors.DiscordJS(client), nodes, {
    moveOnDisconnect: false,
    resume: true,
    resumeTimeout: 30,
    reconnectTries: 10,
    reconnectInterval: 5,
    restTimeout: 30,
  });

  shoukaku.on('ready', (name, reconnected) => {
    console.log(`[lavalink] Node "${name}" ${reconnected ? 'reconnected' : 'connected'} (ready).`);
  });

  shoukaku.on('error', (name, error) => {
    console.error(`[lavalink] Node "${name}" error:`, error?.message || error);
  });

  shoukaku.on('close', (name, code, reason) => {
    console.warn(`[lavalink] Node "${name}" closed (${code}): ${reason || 'no reason'}`);
  });

  shoukaku.on('disconnect', (name, players) => {
    console.warn(`[lavalink] Node "${name}" disconnected (${players} player(s) affected).`);
  });

  return shoukaku;
}

function getIdealNode() {
  if (!shoukaku) return null;
  try {
    const node = shoukaku.getIdealNode();
    if (!node) return null;
    if (node.state !== Constants.State.CONNECTED) return null;
    return node;
  } catch {
    return null;
  }
}

function isLavalinkReady() {
  return Boolean(getIdealNode());
}

async function resolveLavalinkTrack(identifier) {
  const node = getIdealNode();
  if (!node || !identifier) return null;

  try {
    const res = await node.rest.resolve(identifier);
    if (!res || res.loadType === 'empty' || res.loadType === 'error') {
      return null;
    }
    if (res.loadType === 'track') {
      return res.data || null;
    }
    if (res.loadType === 'search') {
      return Array.isArray(res.data) && res.data.length > 0 ? res.data[0] : null;
    }
    if (res.loadType === 'playlist') {
      const tracks = res.data?.tracks;
      return Array.isArray(tracks) && tracks.length > 0 ? tracks[0] : null;
    }
    return null;
  } catch (err) {
    console.warn(`[lavalink] Resolve failed for "${identifier}":`, err?.message || err);
    return null;
  }
}

async function joinLavalinkVoice({ guildId, channelId, shardId = 0 }) {
  if (!shoukaku) throw new Error('Lavalink client is not initialized.');
  return shoukaku.joinVoiceChannel({
    guildId,
    channelId,
    shardId,
    deaf: true,
  });
}

async function leaveLavalinkVoice(guildId) {
  if (!shoukaku || !guildId) return;
  try {
    await shoukaku.leaveVoiceChannel(guildId);
  } catch {
    // Ignore leave errors during teardown
  }
}

module.exports = {
  getIdealNode,
  initLavalink,
  isLavalinkReady,
  joinLavalinkVoice,
  leaveLavalinkVoice,
  resolveLavalinkTrack,
};
