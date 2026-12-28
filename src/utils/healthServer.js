'use strict';

const http = require('node:http');
const { version } = require('../../package.json');
const { config } = require('../config');
const { checkHealth } = require('../db/pool');
const { getActiveVoiceCount } = require('../music/manager');

async function buildHealthPayload(
  client,
  { checkHealthFn = checkHealth, getActiveVoiceCountFn = getActiveVoiceCount } = {}
) {
  const started = Date.now();
  const dbOk = Boolean(await Promise.resolve().then(() => checkHealthFn()).catch(() => false));
  const dbLatencyMs = Date.now() - started;

  const discordReady = Boolean(client?.isReady?.());
  const ok = discordReady && dbOk;
  const mem = process.memoryUsage();
  const rssMb = Number((mem.rss / 1024 / 1024).toFixed(1));
  const heapMb = Number((mem.heapUsed / 1024 / 1024).toFixed(1));
  const wsPingMs = Number.isFinite(client?.ws?.ping) ? Math.round(client.ws.ping) : -1;
  const guilds = client?.guilds?.cache?.size || 0;
  let members = 0;
  if (client?.guilds?.cache?.values) {
    for (const g of client.guilds.cache.values()) {
      members += Number(g?.memberCount) || 0;
    }
  }
  const activeVoice = Number(getActiveVoiceCountFn()) || 0;

  return {
    statusCode: ok ? 200 : 503,
    body: {
      ok,
      status: ok ? 'ok' : 'degraded',
      version,
      botTag: client?.user?.tag || null,
      discordReady,
      wsPingMs,
      dbOk,
      dbLatencyMs,
      uptimeSec: Math.floor(process.uptime()),
      rssMb,
      heapMb,
      guilds,
      members,
      activeVoice,
      timestamp: new Date().toISOString(),
    },
  };
}

function startHealthServer(
  client,
  {
    host = config.health.host,
    port = config.health.port,
    enabled = config.health.enabled,
    checkHealthFn,
    getActiveVoiceCountFn,
  } = {}
) {
  if (!enabled) return null;

  const server = http.createServer(async (req, res) => {
    const method = (req.method || 'GET').toUpperCase();
    const pathname = (req.url || '/').split('?')[0];

    if (pathname !== '/health' && pathname !== '/') {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: false, error: 'Not found' }));
      return;
    }

    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }));
      return;
    }

    try {
      const { statusCode, body } = await buildHealthPayload(client, { checkHealthFn, getActiveVoiceCountFn });
      res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(method === 'HEAD' ? undefined : JSON.stringify(body));
    } catch (error) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(method === 'HEAD' ? undefined : JSON.stringify({ ok: false, error: error?.message || 'Health check error' }));
    }
  });

  server.on('error', (err) => {
    console.warn(`[health] Server error on ${host}:${port}: ${err.message}`);
  });

  server.listen(port, host, () => {
    const addr = server.address();
    const boundPort = addr && typeof addr === 'object' ? addr.port : port;
    console.log(`[health] Listening on http://${host}:${boundPort}/health`);
  });

  if (typeof server.unref === 'function') {
    server.unref();
  }

  return server;
}

module.exports = {
  buildHealthPayload,
  startHealthServer,
};
