'use strict';
/* Contract + smoke test. Run server first: `npm start`, then `npm test`. */
const BASE = process.env.BASE || 'http://localhost:3000';
let passed = 0, failed = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name} ${extra}`); }
};
const j = (r) => r.json();

async function main() {
  // health
  let r = await fetch(`${BASE}/api/health`).then(j);
  ok('GET /api/health', r.status === 'ok');

  // auth
  const email = `fan${Date.now()}@test.dev`;
  r = await fetch(`${BASE}/api/auth/signup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'secret1', name: 'Test Fan' }) }).then(j);
  ok('signup returns token+user', !!r.token && r.user?.role === 'fan');
  const token = r.token;
  const authH = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

  r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'secret1' }) }).then(j);
  ok('login works', !!r.token);

  // matches + balls
  r = await fetch(`${BASE}/api/matches`).then(j);
  ok('GET /matches lists demo', r.matches?.some(m => m.id === 'demo'));
  const sb = r.matches[0].scoreboard;
  ok('scoreboard sane', sb.score >= 0 && sb.wickets >= 0);

  r = await fetch(`${BASE}/api/matches/demo/balls?since=0`).then(j);
  ok('balls have increasing seq', r.balls.length > 0 && r.balls.every((b, i) => i === 0 || b.seq > r.balls[i - 1].seq));
  const lastSeq = r.balls[r.balls.length - 1]?.seq || 0;
  r = await fetch(`${BASE}/api/matches/demo/balls?since=${lastSeq}`).then(j);
  ok('since filter works', r.balls.every(b => b.seq > lastSeq));

  // predictions (may 409 if no over open — accept either, but try)
  const np = sb.nextPrediction;
  if (np) {
    r = await fetch(`${BASE}/api/matches/demo/predictions`, { method: 'POST', headers: authH, body: JSON.stringify({ innings: np.innings, over: np.over, bucket: '6-10' }) });
    ok('prediction accepted for open over', r.status === 201);
    r = await fetch(`${BASE}/api/matches/demo/predictions`, { method: 'POST', headers: authH, body: JSON.stringify({ innings: np.innings, over: np.over, bucket: '0-5' }) });
    ok('double prediction rejected', r.status === 409);
    r = await fetch(`${BASE}/api/matches/demo/leaderboard`).then(j);
    ok('leaderboard has entry', r.leaderboard?.some(l => l.name === 'Test Fan'));
  } else {
    console.log('  · no open over — skipping prediction assertions');
  }

  // unauth prediction rejected
  r = await fetch(`${BASE}/api/matches/demo/predictions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ innings: 1, over: 0, bucket: '0-5' }) });
  ok('prediction requires auth', r.status === 401);

  // chat
  const chatRes = await fetch(`${BASE}/api/matches/demo/chat`, { method: 'POST', headers: authH, body: JSON.stringify({ text: 'What a shot!' }) });
  r = await chatRes.json();
  ok('chat message accepted', chatRes.status === 201 && !!r.message?.id, `status=${chatRes.status} body=${JSON.stringify(r)}`);
  r = await fetch(`${BASE}/api/matches/demo/chat`, { method: 'POST', headers: authH, body: JSON.stringify({ text: 'chutiya bhenchod madarchod' }) });
  ok('abusive chat blocked 422', r.status === 422);
  // rate limit
  let lastStatus = 0;
  for (let i = 0; i < 6; i++) {
    const rr = await fetch(`${BASE}/api/matches/demo/chat`, { method: 'POST', headers: authH, body: JSON.stringify({ text: `msg ${i} nice over` }) });
    lastStatus = rr.status;
  }
  ok('chat rate limit 429', lastStatus === 429, `got ${lastStatus}`);

  // ask
  r = await fetch(`${BASE}/api/matches/demo/ask`, { method: 'POST', headers: authH, body: JSON.stringify({ question: 'Who is the top scorer?' }) }).then(j);
  ok('ask returns answer', typeof r.answer === 'string' && r.answer.length > 10);

  // admin simulate
  r = await fetch(`${BASE}/api/matches/demo/simulate`, { method: 'POST', headers: authH, body: '{}' });
  ok('simulate forbidden for fan', r.status === 403);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
