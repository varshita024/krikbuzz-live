'use strict';
const { WebSocketServer } = require('ws');
const db = require('./db');

// In-process fan-out hub. For multi-instance scale, attach a Redis pub/sub
// subscriber per node and republish ball events (see README "Scaling").
class Hub {
  constructor(server) {
    this.wss = new WebSocketServer({ server, path: '/ws' });
    // matchId -> Set<ws>
    this.rooms = new Map();
    this.wss.on('connection', (ws, req) => this.onConnection(ws, req));
  }

  onConnection(ws, req) {
    const url = new URL(req.url, 'http://localhost');
    const matchId = url.searchParams.get('matchId') || 'demo';
    const since = parseInt(url.searchParams.get('since') || '0', 10) || 0;

    if (!this.rooms.has(matchId)) this.rooms.set(matchId, new Set());
    this.rooms.get(matchId).add(ws);
    ws._matchId = matchId;

    // Replay missed balls in order before any live ones.
    const missed = db.prepare('SELECT * FROM balls WHERE match_id=? AND seq>? ORDER BY seq').all(matchId, since);
    for (const b of missed) this.send(ws, { type: 'ball', ball: b });
    ws.send(JSON.stringify({ type: 'replay_done', from: missed.length ? missed[missed.length - 1].seq : since }));

    ws.on('close', () => {
      const room = this.rooms.get(matchId);
      if (room) { room.delete(ws); if (!room.size) this.rooms.delete(matchId); }
    });
    ws.on('error', () => {});
  }

  send(ws, msg) {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  }

  broadcast(matchId, msg) {
    const room = this.rooms.get(matchId);
    if (!room) return;
    const payload = JSON.stringify(msg);
    for (const ws of room) {
      if (ws.readyState === ws.OPEN) ws.send(payload);
    }
  }
}

module.exports = { Hub };
