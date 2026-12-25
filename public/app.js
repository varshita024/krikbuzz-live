/* Krikbuzz Live — client */
const $ = (s) => document.querySelector(s);
const state = {
  token: localStorage.getItem('kb_token') || null,
  user: JSON.parse(localStorage.getItem('kb_user') || 'null'),
  matchId: 'demo',
  lastSeq: parseInt(localStorage.getItem('kb_seq') || '0', 10) || 0,
  ws: null,
  myPrediction: null,
  overBalls: [],   // balls of current over for strip
  currentOverKey: null,
};

const API = '/api';
async function api(path, opts = {}) {
  const res = await fetch(API + path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}), ...(opts.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || `HTTP ${res.status}`); e.status = res.status; e.data = data; throw e; }
  return data;
}

/* ---------- auth ---------- */
function toggleAuth() {
  $('#authModal').hidden = !$('#authModal').hidden;
  $('#authErr').textContent = '';
  if (state.user) { /* still allow switching account */ }
}
function authMode(m) {
  $('#tabLogin').classList.toggle('active', m === 'login');
  $('#tabSignup').classList.toggle('active', m === 'signup');
  $('#authTitle').textContent = m === 'login' ? 'Welcome back' : 'Join the crowd';
  $('#authName').hidden = m === 'login';
  $('#authSubmit').textContent = m === 'login' ? 'Log in' : 'Create account';
}
$('#authForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const mode = $('#tabSignup').classList.contains('active') ? 'signup' : 'login';
  const body = { email: $('#authEmail').value.trim(), password: $('#authPass').value };
  if (mode === 'signup') body.name = $('#authName').value.trim();
  try {
    const { token, user } = await api(`/auth/${mode}`, { method: 'POST', body: JSON.stringify(body) });
    state.token = token; state.user = user;
    localStorage.setItem('kb_token', token); localStorage.setItem('kb_user', JSON.stringify(user));
    $('#authModal').hidden = true;
    renderUser(); toast(`Hey ${user.name}! You're in.`);
  } catch (err) { $('#authErr').textContent = err.message; }
});
function renderUser() {
  $('#authBtn').textContent = state.user ? state.user.name : 'Sign in';
}

/* ---------- tabs ---------- */
document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach(x => x.classList.remove('active'));
  document.querySelectorAll('.panel').forEach(x => x.classList.remove('active'));
  t.classList.add('active');
  $('#tab-' + t.dataset.tab).classList.add('active');
  if (t.dataset.tab === 'chat') loadChat();
}));

/* ---------- websocket ---------- */
function connectWS() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws?matchId=${state.matchId}&since=${state.lastSeq}`);
  state.ws = ws;
  ws.onopen = () => { setConn('on'); };
  ws.onclose = () => { setConn('off'); setTimeout(connectWS, 1500); };
  ws.onerror = () => setConn('mid');
  ws.onmessage = (ev) => {
    let msg; try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.type === 'ball') onBall(msg.ball);
    else if (msg.type === 'scoreboard') onScoreboard(msg.scoreboard);
    else if (msg.type === 'chat') onChat(msg.message);
    else if (msg.type === 'leaderboard') renderLeaderboard(msg.leaderboard);
    else if (msg.type === 'commentary') upgradeCommentary(msg.seq, msg.commentary);
    else if (msg.type === 'replay_done') setConn('on');
  };
}
function setConn(m) {
  const el = $('#connStatus');
  el.className = 'conn ' + (m === 'on' ? '' : m);
  el.title = m === 'on' ? 'Live' : m === 'mid' ? 'Reconnecting…' : 'Offline — retrying';
}

/* ---------- ball feed ---------- */
function ballClass(b) {
  if (b.is_wicket) return 'wkt';
  if (b.is_wide || b.is_noball) return 'extra';
  if (b.bat_runs === 6) return 'six';
  if (b.bat_runs === 4) return 'four';
  return '';
}
function ballScoreText(b) {
  if (b.is_wicket) return 'W';
  if (b.is_wide) return 'wd';
  if (b.is_noball) return 'nb';
  return b.bat_runs === 0 ? '•' : String(b.bat_runs);
}
function onBall(b) {
  state.lastSeq = Math.max(state.lastSeq, b.seq);
  localStorage.setItem('kb_seq', String(state.lastSeq));

  // new match looping: first ball of a fresh game clears the old feed
  if (b.innings === 1 && b.over === 0 && b.ball_in_over === 1 && state.lastBallSeq && b.seq - state.lastBallSeq > 5) {
    $('#feed').innerHTML = '';
    state.overBalls = []; state.currentOverKey = null;
  }
  state.lastBallSeq = b.seq;

  const feed = $('#feed');
  const empty = $('#feedEmpty');
  if (empty) empty.hidden = true;

  const row = document.createElement('div');
  row.className = 'ball-row';
  row.dataset.seq = b.seq;
  const cls = ballClass(b);
  const overLabel = `${b.innings === 2 ? '2nd' : '1st'} inn · over ${b.over + 1}.${b.ball_in_over}`;
  const extras = [b.is_wide ? 'Wide' : '', b.is_noball ? 'No ball' : '', b.is_wicket ? 'Wicket' : ''].filter(Boolean).join(' · ');
  row.innerHTML = `
    <div class="ball-num"><b>${ballScoreText(b)}</b><span>${overLabel}</span></div>
    <div class="ball-body">
      <div class="ball-score ${cls}">${b.bat_runs > 0 && !b.is_wicket ? '+' + b.bat_runs : ballScoreText(b)}
        ${b.is_wicket ? '<span class="badge w">WKT</span>' : ''}
        ${(b.is_wide || b.is_noball) ? '<span class="badge x">EXTRA</span>' : ''}
      </div>
      <div class="ball-meta">${b.batter} vs ${b.bowler} · ${extras || 'legal delivery'}</div>
      <div class="ball-cmt" data-cmt>${b.commentary || ''}</div>
    </div>`;
  feed.prepend(row);
  // keep feed bounded
  while (feed.children.length > 80) feed.lastChild.remove();

  // over strip
  const key = `${b.innings}:${b.over}`;
  if (state.currentOverKey !== key) { state.currentOverKey = key; state.overBalls = []; renderOverStrip(); }
  state.overBalls.push(b);
  renderOverStrip();
}
function upgradeCommentary(seq, text) {
  const el = document.querySelector(`.ball-row[data-seq="${seq}"] [data-cmt]`);
  if (el) el.textContent = text;
}
function renderOverStrip() {
  const strip = $('#overStrip');
  strip.innerHTML = '';
  for (const b of state.overBalls.slice(-6)) {
    const d = document.createElement('div');
    d.className = 'ball-dot new ' + ballClass(b);
    d.textContent = ballScoreText(b);
    d.title = `${b.batter} vs ${b.bowler}`;
    strip.appendChild(d);
  }
}

/* ---------- scoreboard ---------- */
function onScoreboard(sb) {
  $('#score').textContent = sb.score;
  $('#wickets').textContent = '/' + sb.wickets;
  $('#overs').textContent = sb.overs;
  $('#runRate').textContent = sb.runRate.toFixed(2);
  $('#teamBat').textContent = sb.battingTeam.slice(0, 3).toUpperCase();
  $('#striker').textContent = sb.striker;
  $('#nonStriker').textContent = '· ' + sb.nonStriker;
  $('#bowler').textContent = sb.bowler;
  const tw = $('#targetWrap');
  if (sb.target != null) { tw.hidden = false; $('#target').textContent = sb.target; }
  else tw.hidden = true;
  const chip = $('#statusChip');
  chip.textContent = sb.status === 'finished' ? 'MATCH COMPLETE' : sb.status === 'innings_break' ? 'INNINGS BREAK' : 'LIVE';
  chip.className = 'status-chip' + (sb.status === 'live' ? '' : ' ' + (sb.status === 'finished' ? 'done' : 'break'));
  $('#matchName').textContent = `${sb.battingTeam} vs ${sb.bowlingTeam}`;
  document.title = `${sb.battingTeam} ${sb.score}/${sb.wickets} (${sb.overs}) — Krikbuzz Live`;

  // predictions context
  const np = sb.nextPrediction;
  if (np) {
    $('#predOver').textContent = np.over + 1;
    $('#predInn').textContent = np.innings;
    $('#predictHint').innerHTML = `Runs in over <b>${np.over + 1}</b> (innings <b>${np.innings}</b>) — locks when the over starts`;
    state.nextPred = np;
  } else {
    $('#predictHint').textContent = 'No over open for predictions right now.';
    state.nextPred = null;
  }
  // innings summary card
  const card = $('#inningsCard');
  if (sb.status === 'live') card.hidden = true;
  if (sb.status === 'finished' && sb.inningsEnds && sb.inningsEnds.length) {
    card.hidden = false;
    card.innerHTML = '<h3>Full time</h3><ul>' + sb.inningsEnds.map(e =>
      `<li><b>Innings ${e.innings}:</b> ${e.score}/${e.wickets} (${e.overs} ov)</li>`).join('') + '</ul>';
  }
}

/* ---------- predictions ---------- */
document.querySelectorAll('.bucket').forEach(btn => btn.addEventListener('click', async () => {
  if (!state.user) { toggleAuth(); toast('Sign in to predict'); return; }
  if (!state.nextPred) { toast('No over is open for predictions'); return; }
  document.querySelectorAll('.bucket').forEach(b => b.classList.remove('sel'));
  btn.classList.add('sel');
  try {
    await api(`/matches/${state.matchId}/predictions`, {
      method: 'POST',
      body: JSON.stringify({ innings: state.nextPred.innings, over: state.nextPred.over, bucket: btn.dataset.b }),
    });
    $('#predictMsg').textContent = 'Locked in! Good luck 🍀';
    toast('Prediction locked');
  } catch (err) {
    btn.classList.remove('sel');
    $('#predictMsg').textContent = err.message;
    if (err.status === 409) toast(err.message);
  }
}));
async function loadLeaderboard() {
  try { const { leaderboard } = await api(`/matches/${state.matchId}/leaderboard`); renderLeaderboard(leaderboard); } catch {}
}
function renderLeaderboard(rows) {
  const el = $('#leaderboard');
  if (!rows || !rows.length) { el.innerHTML = '<li class="empty-sm">No predictions yet — be the first!</li>'; return; }
  el.innerHTML = rows.map((r, i) => `
    <li><span class="rank">${i + 1}</span><span>${escapeHtml(r.name)}</span>
    <span class="pts">${r.points} pts</span></li>`).join('');
}

/* ---------- chat ---------- */
async function loadChat() {
  try {
    const { messages } = await api(`/matches/${state.matchId}/chat?since=0`);
    const log = $('#chatLog');
    log.innerHTML = '';
    messages.slice(-40).forEach(onChat);
    log.scrollTop = log.scrollHeight;
  } catch {}
}
function onChat(m) {
  const log = $('#chatLog');
  if (!log) return;
  const div = document.createElement('div');
  div.className = 'chat-msg';
  const hue = (m.userId * 47) % 360;
  div.innerHTML = `
    <div class="avatar" style="--h:${hue}">${escapeHtml((m.name || '?')[0].toUpperCase())}</div>
    <div class="chat-body"><b style="color:hsl(${hue},80%,70%)">${escapeHtml(m.name)}</b>${escapeHtml(m.text)}
    <time>${new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time></div>`;
  log.appendChild(div);
  while (log.children.length > 100) log.firstChild.remove();
  log.scrollTop = log.scrollHeight;
}
$('#chatForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.user) { toggleAuth(); toast('Sign in to chat'); return; }
  const input = $('#chatInput');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  try { await api(`/matches/${state.matchId}/chat`, { method: 'POST', body: JSON.stringify({ text }) }); }
  catch (err) { toast(err.message); input.value = text; }
});

/* ---------- ask ---------- */
function askQuick(q) { $('#askInput').value = q; $('#askForm').dispatchEvent(new Event('submit')); }
$('#askForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.user) { toggleAuth(); toast('Sign in to ask the match'); return; }
  const input = $('#askInput');
  const q = input.value.trim();
  if (!q) return;
  input.value = '';
  const log = $('#askLog');
  log.insertAdjacentHTML('beforeend', `<div class="ask-item q">${escapeHtml(q)}</div>`);
  const thinking = document.createElement('div');
  thinking.className = 'ask-item a'; thinking.innerHTML = '<b>Krikbuzz AI</b><i>thinking…</i>';
  log.appendChild(thinking); log.scrollTop = log.scrollHeight;
  try {
    const { answer } = await api(`/matches/${state.matchId}/ask`, { method: 'POST', body: JSON.stringify({ question: q }) });
    thinking.innerHTML = `<b>Krikbuzz AI</b>${escapeHtml(answer)}`;
  } catch (err) {
    thinking.innerHTML = `<b>Krikbuzz AI</b>Sorry — ${escapeHtml(err.message)}`;
  }
  log.scrollTop = log.scrollHeight;
});

/* ---------- utils ---------- */
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(t._h); t._h = setTimeout(() => t.hidden = true, 3200);
}

/* ---------- boot ---------- */
(async function boot() {
  renderUser();
  try {
    const { matches } = await api('/matches');
    const m = matches[0];
    $('#matchName').textContent = m.name;
    onScoreboard(m.scoreboard);
    // load recent balls for instant paint, then WS replay handles the rest
    const { balls } = await api(`/matches/${state.matchId}/balls?since=${Math.max(0, state.lastSeq - 30)}`);
    const feed = $('#feed'); $('#feedEmpty').hidden = balls.length > 0;
    // show most recent first
    for (const b of balls.slice(-40).reverse()) { /* rendered via onBall below */ }
    // seed state without full animation by rendering directly
    feed.innerHTML = '';
    for (const b of balls.slice(-40).reverse()) {
      state.lastSeq = Math.max(state.lastSeq, b.seq);
      const row = document.createElement('div');
      row.className = 'ball-row'; row.dataset.seq = b.seq;
      const cls = ballClass(b);
      row.innerHTML = `
        <div class="ball-num"><b>${ballScoreText(b)}</b><span>over ${b.over + 1}.${b.ball_in_over}</span></div>
        <div class="ball-body">
          <div class="ball-score ${cls}">${b.bat_runs > 0 && !b.is_wicket ? '+' + b.bat_runs : ballScoreText(b)}
            ${b.is_wicket ? '<span class="badge w">WKT</span>' : ''}${(b.is_wide || b.is_noball) ? '<span class="badge x">EXTRA</span>' : ''}</div>
          <div class="ball-meta">${b.batter} vs ${b.bowler}</div>
          <div class="ball-cmt" data-cmt>${b.commentary || ''}</div>
        </div>`;
      feed.appendChild(row);
      const key = `${b.innings}:${b.over}`;
      if (state.currentOverKey !== key) { state.currentOverKey = key; state.overBalls = []; }
      state.overBalls.push(b);
    }
    renderOverStrip();
    state.lastBallSeq = state.lastSeq;
    localStorage.setItem('kb_seq', String(state.lastSeq));
    loadLeaderboard();
  } catch (err) {
    toast('Could not load match — retrying');
    setTimeout(boot, 3000);
  }
  connectWS();
})();
