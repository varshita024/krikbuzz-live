'use strict';
/**
 * LLM layer. Uses an OpenAI-compatible chat endpoint when LLM_API_KEY is set
 * (works with Groq, OpenRouter, Together, local vLLM...). Otherwise — or on any
 * failure — falls back to deterministic, data-grounded heuristics so the live
 * feed NEVER blocks on the model.
 *
 * Env:
 *   LLM_BASE_URL  e.g. https://api.groq.com/openai/v1  (default: OpenRouter)
 *   LLM_API_KEY   provider key
 *   LLM_MODEL     e.g. llama-3.3-70b-versatile
 */

const LLM_BASE_URL = (process.env.LLM_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/$/, '');
const LLM_API_KEY = process.env.LLM_API_KEY || '';
const LLM_MODEL = process.env.LLM_MODEL || 'meta-llama/llama-3.3-70b-instruct:free';

async function chat(messages, { maxTokens = 120, temperature = 0.8, timeoutMs = 6000 } = {}) {
  if (!LLM_API_KEY) return null;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${LLM_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${LLM_API_KEY}`,
        ...(process.env.LLM_REFERER ? { 'HTTP-Referer': process.env.LLM_REFERER } : {}),
      },
      body: JSON.stringify({ model: LLM_MODEL, messages, max_tokens: maxTokens, temperature }),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const json = await res.json();
    return json?.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

/* ---------------- commentary ---------------- */

const BATTER_NAMES = ['V Kohli', 'R Sharma', 'S Gill', 'I Kishan', 'KL Rahul', 'Shubman Gill', 'R Pant'];
const BOWLER_NAMES = ['J Bumrah', 'M Siraj', 'K Yadav', 'R Ashwin', 'I Sharma', 'Arshdeep Singh'];

function fallbackCommentary(ball) {
  const b = ball.batter, bow = ball.bowler;
  if (ball.is_wicket) return `${b} miscues and ${bow} strikes — HUGE WICKET! The crowd is on its feet.`;
  if (ball.is_wide) return `Wide called against ${bow}. Pressure building in the over.`;
  if (ball.is_noball) return `No-ball! ${bow} oversteps, free hit for ${b}.`;
  const bits = [];
  if (ball.runs === 4) bits.push(`${b} finds the gap and races away — FOUR!`);
  else if (ball.runs === 6) bits.push(`${b} launches it into the stands — MASSIVE SIX!`);
  else if (ball.runs === 0) bits.push(`Beaten! ${bow} wins the duel. Dot ball.`);
  else if (ball.runs === 1 || ball.runs === 2) bits.push(`${b} works it into the gap for ${ball.runs} run${ball.runs > 1 ? 's' : ''}.`);
  else if (ball.runs === 3) bits.push(`They run hard — ${b} and the non-striker scamper through for three.`);
  else bits.push(`${b} nudges it away for ${ball.runs} run${ball.runs > 1 ? 's' : ''}.`);
  if (ball.over === 19 && ball.ball_in_over === 6 && !ball.is_wicket) bits.push('Final ball of the over!');
  return bits.join(' ');
}

async function commentary(ball) {
  const prompt = [
    { role: 'system', content: 'You are a crisp cricket commentator. Write ONE energetic line (max 20 words) about this delivery. Use only the facts given. No statistics you are not given.' },
    { role: 'user', content: JSON.stringify({ batter: ball.batter, bowler: ball.bowler, runs: ball.runs, over: ball.over, ball_in_over: ball.ball_in_over, wicket: !!ball.is_wicket, wide: !!ball.is_wide, noball: !!ball.is_noball }) },
  ];
  const out = await chat(prompt, { maxTokens: 60, temperature: 0.9 });
  return (out && out.split('\n')[0].slice(0, 200)) || fallbackCommentary(ball);
}

/* ---------------- chat moderation ---------------- */

const ABUSE = /\b(kill yourself|kys|chutiya|madarchod|bhosdike|bhenchod|randi|harami|go to hell|fuck|shit|bitch|slut|rape|nude|porn)\b/i;

async function moderate(text) {
  if (typeof text !== 'string') return { ok: false, reason: 'empty' };
  const clean = text.trim();
  if (!clean) return { ok: false, reason: 'empty' };
  if (clean.length > 300) return { ok: false, reason: 'too_long' };
  if (ABUSE.test(clean)) return { ok: false, reason: 'abuse' };
  const out = await chat([
    { role: 'system', content: 'You moderate live sports chat. Reply with exactly ALLOW or BLOCK. BLOCK only for abuse, hate speech, harassment, spam, or sexual content. Normal excitement, slang, team rivalry and profanity-lite banter = ALLOW.' },
    { role: 'user', content: clean },
  ], { maxTokens: 5, temperature: 0, timeoutMs: 4000 });
  if (out && /^BLOCK/i.test(out)) return { ok: false, reason: 'abuse' };
  return { ok: true };
}

/* ---------------- Ask the match ---------------- */

function bucketOf(runs) { return runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+'; }

function fallbackAsk(stats, question) {
  const q = question.toLowerCase();
  if (/top scorer|highest run|most run/.test(q)) {
    const t = stats.topScorers[0];
    return t ? `${t.name} is the top scorer with ${t.runs} runs off ${t.balls} balls.` : 'No batting data recorded yet.';
  }
  if (/score|running|how many run|current/.test(q)) {
    return `It's ${stats.score}/${stats.wickets} after ${stats.overs} overs in innings ${stats.innings}.`;
  }
  if (/wicket|fall of|how many wicket/.test(q)) {
    return `${stats.wickets} wicket${stats.wickets === 1 ? '' : 's'} have fallen so far this innings.`;
  }
  if (/run rate|rr\b/.test(q)) {
    return `The run rate is ${stats.runRate.toFixed(2)}.`;
  }
  if (/prediction|predict|leaderboard/.test(q)) {
    const l = stats.leaderboard[0];
    return l ? `${l.name} leads the prediction leaderboard with ${l.points} points.` : 'No predictions yet this match.';
  }
  if (/over|last over|current over/.test(q)) {
    return `They are in over ${stats.over + 1}, ball ${stats.ballInOver} of innings ${stats.innings}.`;
  }
  if (/who is (playing|batting|bowling)|teams|playing/.test(q)) {
    return `It's ${stats.battingTeam} batting against ${stats.bowlingTeam}.`;
  }
  if (/bye|goodbye|thanks/.test(q)) return "You're welcome! Enjoy the match.";
  return null; // signal: not answerable
}

async function ask(stats, question) {
  const fb = fallbackAsk(stats, question);
  const out = await chat([
    { role: 'system', content: `You answer questions about a live cricket match using ONLY the JSON stats provided. If the stats cannot answer the question, reply exactly: CANNOT_ANSWER. Be brief (max 40 words).` },
    { role: 'user', content: `STATS: ${JSON.stringify(stats)}\nQUESTION: ${question}` },
  ], { maxTokens: 100, temperature: 0.3, timeoutMs: 6000 });
  if (out && !/CANNOT_ANSWER/i.test(out)) return out.split('\n')[0].slice(0, 500);
  if (fb) return fb;
  if (out && /CANNOT_ANSWER/i.test(out)) return "I can only answer questions about this match's score, wickets, overs, run rate, top scorers, predictions and the current over — the data doesn't cover that.";
  return "I can only answer questions about this match's live score, wickets, overs, run rate, top scorers, predictions and current over. Try asking \"who is the top scorer?\"";
}

/* ---------------- innings summary (G2) ---------------- */

async function inningsSummary(stats) {
  const out = await chat([
    { role: 'system', content: 'Summarise a completed cricket innings in 3 short highlights (bullets ok, max 40 words total). Use only the stats given.' },
    { role: 'user', content: JSON.stringify(stats) },
  ], { maxTokens: 120, temperature: 0.7 });
  if (out) return out;
  const t = stats.topScorers[0];
  return `${stats.score}/${stats.wickets} in ${stats.overs} overs (RR ${stats.runRate.toFixed(2)}). ${t ? `${t.name} top scored with ${t.runs}.` : 'No notable batting.'}`;
}

module.exports = { chat, commentary, moderate, ask, inningsSummary, fallbackAsk, bucketOf };
