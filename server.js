'use strict';
const http = require('http');
const path = require('path');
const express = require('express');
const db = require('./src/db');
const { MatchEngine } = require('./src/engine');
const { Hub } = require('./src/hub');
const { buildRoutes } = require('./src/routes');
const llm = require('./src/llm');

const PORT = process.env.PORT || 3000;
const SIM_INTERVAL = Math.max(1500, parseInt(process.env.SIM_INTERVAL_MS || '2600', 10)); // >=1 ball / 3s

const app = express();
app.use(express.json({ limit: '100kb' }));

const engines = new Map();
function getEngine(id) {
  if (!engines.has(id)) {
    try { engines.set(id, new MatchEngine(id)); }
    catch { return engines.get('demo'); }
  }
  return engines.get(id);
}
getEngine('demo');

const server = http.createServer(app);
const hub = new Hub(server);

// wire engine events -> ws fanout + scoreboard pushes
function wireEngine(eng) {
  eng.onEvent((msg) => {
    hub.broadcast(eng.matchId, msg);
    if (msg.type === 'ball') {
      // push lightweight scoreboard after each ball so all clients stay in sync
      hub.broadcast(eng.matchId, { type: 'scoreboard', scoreboard: eng.scoreboard() });
      llmUpgradeCommentary(msg.ball);
    }
  });
}
for (const id of engines.keys()) wireEngine(engines.get(id));

async function llmUpgradeCommentary(ball) {
  // If an LLM key is configured, generate a richer commentary line and update the row.
  const out = await llm.chat([
    { role: 'system', content: 'One-line cricket commentary, max 20 words, only facts given.' },
    { role: 'user', content: JSON.stringify(ball) },
  ], { maxTokens: 60, temperature: 0.9, timeoutMs: 5000 });
  if (!out) return;
  const line = out.split('\n')[0].slice(0, 200);
  db.prepare('UPDATE balls SET commentary=? WHERE seq=?').run(line, ball.seq);
  hub.broadcast(ball.match_id, { type: 'commentary', seq: ball.seq, commentary: line });
}

app.use('/api', buildRoutes({ engines: { get: getEngine }, hub }));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// static UI
app.use(express.static(path.join(__dirname, 'public')));
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

// simulator loop
let simRunning = false;
async function tick() {
  if (simRunning) return;
  simRunning = true;
  try {
    for (const eng of engines.values()) {
      eng.maybeResume();
      // finished match? celebrate for a bit, then reset and loop forever
      if (eng.state.status === 'finished') {
        if (!eng.finishedAt) eng.finishedAt = Date.now();
        if (Date.now() - eng.finishedAt > 20000) {
          eng.reset();
          hub.broadcast(eng.matchId, { type: 'scoreboard', scoreboard: eng.scoreboard() });
          hub.broadcast(eng.matchId, { type: 'leaderboard', leaderboard: require('./src/routes').leaderboard(eng.matchId) });
        }
        continue;
      }
      const ball = await eng.nextBall();
      if (ball) hub.broadcast(eng.matchId, { type: 'scoreboard', scoreboard: eng.scoreboard() });
    }
  } catch (e) {
    console.error('simulator error', e);
  } finally {
    simRunning = false;
    setTimeout(tick, SIM_INTERVAL);
  }
}
setTimeout(tick, 1000);

// periodic leaderboard refresh for connected rooms
setInterval(() => {
  for (const id of engines.keys()) {
    hub.broadcast(id, { type: 'leaderboard', leaderboard: require('./src/routes').leaderboard(id) });
  }
}, 15000);

server.listen(PORT, () => {
  console.log(`Krikbuzz Live → http://localhost:${PORT}`);
});
