import { memo, useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { Ball } from '@krikbuzz/shared';
import { Zap, MessageSquare, Trophy, HelpCircle, LayoutList } from 'lucide-react';
import type { Tab } from '../store';

/* ---------- ball feed ---------- */
function ballTone(b: Ball): string {
  if (b.wicketPlayer) return 'wkt';
  if (!b.isLegal) return 'extra';
  if (b.runsBat === 6) return 'six';
  if (b.runsBat === 4) return 'four';
  return '';
}
function ballText(b: Ball): string {
  if (b.wicketPlayer) return 'W';
  if (!b.isLegal) return b.extraType === 'wide' ? 'wd' : 'nb';
  return b.runsBat === 0 ? '·' : String(b.runsBat);
}

const ACCENT: Record<string, string> = { wkt: '#C81E3A', six: '#FFB000', four: '#FFB000', extra: '#8b93b8' };
const FeedItem = memo(function FeedItem({ b, cmt }: { b: Ball; cmt?: string }) {
  const tone = ballTone(b);
  return (
    <li className="card feed-item p-3 flex gap-3 items-start" style={{ borderLeftColor: ACCENT[tone] ?? 'transparent' }}>
      <div className={`w-9 h-9 rounded-xl flex flex-col items-center justify-center font-display font-extrabold text-sm flex-none ${
        tone === 'wkt' ? 'bg-[#C81E3A]/30 text-white' :
        tone === 'six' ? 'bg-[#FFB000]/20 text-[#FFB000]' :
        tone === 'four' ? 'bg-[#FFB000]/10 text-[#FFB000]' :
        tone === 'extra' ? 'bg-white/10 text-white' : 'bg-white/5 text-[#8b93b8]'}`}>
        <span>{ballText(b)}</span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold">
          {b.wicketPlayer ? `${b.wicketPlayer} out` : `${b.batter} ${b.runsBat > 0 ? `+${b.runsBat}` : ''}`}
          <span className="text-[#8b93b8] font-normal text-xs ml-2">{b.bowler} · over {b.over}.{b.ballInOver}</span>
        </div>
        {cmt && <div className="text-xs text-[#aab2d5] italic mt-0.5 truncate">{cmt}</div>}
      </div>
      <span className="text-[10px] text-[#8b93b8] tnum flex-none">{b.innings === 2 ? '2nd' : '1st'} inn</span>
    </li>
  );
});

export function BallFeed() {
  const balls = useStore(s => s.balls);
  const commentary = useStore(s => s.commentary);
  const newCount = useStore(s => s.newBallsCount);
  const clearNew = useStore(s => s.clearNewBalls);
  const lastBall = balls[0];

  return (
    <section aria-label="Ball-by-ball feed">
      <div className="flex items-center justify-between mb-2">
        <h2 className="font-display text-lg font-bold tracking-wide sec-title">Ball by ball</h2>
        {newCount > 0 && (
          <button className="new-balls-pill" onClick={() => { window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' }); clearNew(); }}>
            {newCount} new ball{newCount > 1 ? 's' : ''} ↓
          </button>
        )}
      </div>
      {balls.length === 0 ? (
        <div className="card p-8 text-center text-[#8b93b8]">
          <div className="skel h-16 w-16 rounded-full mx-auto mb-3" />
          <p>Waiting for the first ball…</p>
        </div>
      ) : (
        <ol className="space-y-2" aria-live="polite" aria-label="Deliveries">
          {balls.map(b => (
            <FeedItem key={b.seq} b={b} cmt={commentary[b.seq] ?? b.commentary} />
          ))}
        </ol>
      )}
      {/* polite live region announcing latest ball */}
      <div className="sr-only" role="status">{lastBall ? `Ball ${lastBall.seq}: ${lastBall.wicketPlayer ? 'wicket' : `${lastBall.runsBat} runs`}` : ''}</div>
    </section>
  );
}

/* ---------- scorecard ---------- */
export function ScorecardPanel() {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['scorecard'],
    queryFn: () => api<any>('/matches/demo/scorecard'),
    refetchInterval: 10000,
  });
  if (isLoading) return <div className="card p-6 space-y-3"><div className="skel h-6 w-40" /><div className="skel h-24" /><div className="skel h-24" /></div>;
  if (isError || !data) return <div className="card p-6 text-center text-[#fda4af]">Failed to load scorecard. <button className="underline" onClick={() => refetch()}>Retry</button></div>;
  const card = (inn: any, label: string) => inn && (
    <div className="card p-4 mt-3">
      <h3 className="font-display font-bold">Innings {label}: {inn.runs}/{inn.wickets} ({inn.overs}) · RR {inn.runRate}</h3>
      <div className="overflow-x-auto mt-2">
        <table className="w-full text-sm tnum">
          <thead><tr className="text-[#8b93b8] text-xs uppercase"><th className="text-left py-1">Batter</th><th>R</th><th>B</th><th>4s</th><th>6s</th></tr></thead>
          <tbody>
            {inn.batting.map((p: any) => (
              <tr key={p.name} className="border-t border-white/5">
                <td className="py-1.5">{p.name}{p.out ? '' : ' *'}</td><td className="text-center">{p.runs}</td><td className="text-center">{p.balls}</td><td className="text-center">{p.fours}</td><td className="text-center">{p.sixes}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="overflow-x-auto mt-3">
        <table className="w-full text-sm tnum">
          <thead><tr className="text-[#8b93b8] text-xs uppercase"><th className="text-left py-1">Bowler</th><th>O</th><th>R</th><th>W</th></tr></thead>
          <tbody>
            {inn.bowling.map((p: any) => (
              <tr key={p.name} className="border-t border-white/5">
                <td className="py-1.5">{p.name}</td><td className="text-center">{Math.floor(p.balls / 6)}.{p.balls % 6}</td><td className="text-center">{p.runs}</td><td className="text-center">{p.wickets}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {inn.fallOfWickets?.length > 0 && (
        <div className="mt-3 text-xs text-[#8b93b8]">Fall of wickets: {inn.fallOfWickets.map((w: any) => `${w.player} (${w.runs}-${w.wickets})`).join(', ')}</div>
      )}
    </div>
  );
  return (
    <section aria-label="Scorecard">
      {card(data.innings1, '1')}
      {card(data.innings2, '2')}
      {data.target != null && <div className="card p-3 mt-3 text-sm text-[#FFB000] font-semibold">Target: {data.target}</div>}
    </section>
  );
}

/* ---------- predictions ---------- */
export function PredictPanel() {
  const sb = useStore(s => s.scoreboard);
  const token = useStore(s => s.token);
  const lb = useStore(s => s.leaderboard);
  const [sel, setSel] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const open = sb?.openOver;

  const doPredict = async (bucket: string, innings: number, over: number) => {
    setSel(bucket); setMsg('Locking in…');
    try {
      await api('/matches/demo/predictions', { body: { innings, over, bucket } });
      setMsg('Locked in! Points land when the over ends.');
    } catch (e: any) {
      setSel(null);
      setMsg(e.message || 'Prediction failed');
    }
  };
  const predict = (bucket: string) => {
    if (!open) { setMsg('No over is open right now.'); return; }
    if (!token) { useStore.getState().requireAuth(() => doPredict(bucket, open.innings, open.over)); return; }
    void doPredict(bucket, open.innings, open.over);
  };

  return (
    <section className="space-y-3" aria-label="Predictions">
      <div className="card p-4">
        <h2 className="font-display text-lg font-bold sec-title">Predict the next over</h2>
        {open ? (
          <>
            <p className="text-sm text-[#8b93b8] mt-1">Over {open.over} · Innings {open.innings} — locks when its first ball is bowled.</p>
            <div className="grid grid-cols-3 gap-2 mt-3">
              {(['0-5', '6-10', '11+'] as const).map(b => (
                <button key={b} onClick={() => predict(b)}
                  className={`card-lift rounded-xl border p-4 text-center transition ${sel === b ? 'border-[#FFB000] bg-gradient-to-b from-[#FFB000]/20 to-[#FFB000]/5 shadow-[0_0_20px_-6px_rgba(255,176,0,.6)]' : 'border-white/10 bg-white/5 hover:border-[#FFB000]/50'}`}>
                  <div className="font-display text-2xl font-extrabold">{b}</div>
                  <div className="text-[10px] uppercase tracking-wider text-[#8b93b8]">{b === '0-5' ? 'dot-heavy' : b === '6-10' ? 'steady' : 'blitz'}</div>
                </button>
              ))}
            </div>
            {msg && <p className="text-xs mt-2 text-[#FFB000]" role="status">{msg}</p>}
          </>
        ) : (
          <p className="text-sm text-[#8b93b8] mt-2">{sb?.status === 'finished' ? 'Match finished — next game starting soon.' : 'No prediction window open.'}</p>
        )}
      </div>
      <div className="card p-4">
        <h2 className="font-display text-lg font-bold flex items-center gap-2"><Trophy size={18} className="text-[#FFB000]" /> Leaderboard</h2>
        {lb.length === 0 ? <p className="text-sm text-[#8b93b8] mt-2">No predictions yet — be the first!</p> : (
          <ol className="mt-2 space-y-1">
            {lb.slice(0, 20).map((r, i) => (
              <li key={r.userId} className={`flex items-center gap-3 text-sm rounded-lg px-2 py-1.5 ${r.isYou ? 'bg-[#FFB000]/10 border border-[#FFB000]/30' : ''}`}>
                <span className={`w-6 h-6 rounded-lg flex items-center justify-center text-xs font-extrabold ${i === 0 ? 'bg-[#FFB000] text-black' : i === 1 ? 'bg-[#cbd5e1] text-black' : i === 2 ? 'bg-[#d97706] text-white' : 'bg-white/10 text-[#8b93b8]'}`}>{r.rank}</span>
                <span className="flex-1 truncate">{r.name}{r.isYou ? ' (you)' : ''}</span>
                <span className="text-[#FFB000] font-bold tnum">{r.points} pts</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}

/* ---------- chat ---------- */
export function ChatPanel() {
  const chat = useStore(s => s.chat);
  const token = useStore(s => s.token);
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [chat.length]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setInterval(() => setCooldown(c => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [cooldown > 0]);

  const doSend = async (msg: string) => {
    setErr('');
    try {
      await api('/matches/demo/chat', { body: { text: msg } });
      setText('');
    } catch (ex: any) {
      if (ex.status === 429) { setErr('Easy there! Max 5 messages per 10 seconds.'); setCooldown(10); }
      else if (ex.status === 422) { setErr('That message can\'t be shown — keep it friendly. Your text is still here.'); }
      else setErr(ex.message || 'Failed to send');
    }
  };
  const send = (e: React.FormEvent) => {
    e.preventDefault();
    const msg = text.trim();
    if (!msg) return;
    if (!token) { useStore.getState().requireAuth(() => doSend(msg)); return; }
    void doSend(msg);
  };

  return (
    <section className="flex flex-col" aria-label="Fan chat">
      <h2 className="font-display text-lg font-bold tracking-wide sec-title mb-2">Fan chat</h2>
      <div ref={logRef} className="card flex-1 min-h-[40vh] max-h-[55vh] overflow-y-auto p-3 space-y-2" aria-live="polite">
        {chat.length === 0 && <p className="text-sm text-[#8b93b8] text-center py-8">No messages yet — say cheer! 🎉</p>}
        {chat.map(m => (
          <div key={m.id} className="flex gap-2 items-start">
            <div className="w-7 h-7 rounded-lg bg-[#17205C] border border-white/10 flex items-center justify-center text-xs font-bold flex-none">
              {(m.name || '?')[0].toUpperCase()}
            </div>
            <div className="text-sm">
              <span className="font-semibold text-[#FFB000]">{m.name}</span>{' '}
              <span className="text-[#dfe3f5]">{m.text}</span>
            </div>
          </div>
        ))}
      </div>
      {err && <p className="text-xs text-[#fda4af] mt-2" role="alert">{err}{cooldown > 0 ? ` (${cooldown}s)` : ''}</p>}
      <form onSubmit={send} className="flex gap-2 mt-2">
        <input value={text} onChange={e => setText(e.target.value)} maxLength={280}
          placeholder="Cheer for your team…" aria-label="Chat message"
          className="flex-1 rounded-xl bg-white/5 border border-white/10 px-3 py-2.5 text-sm outline-none focus:border-[#FFB000]/60" />
        <button type="submit" disabled={cooldown > 0} className="btn-accent rounded-xl px-4 text-sm">
          {cooldown > 0 ? cooldown : 'Send'}
        </button>
      </form>
    </section>
  );
}

/* ---------- ask ---------- */
export function AskPanel() {
  const token = useStore(s => s.token);
  const [q, setQ] = useState('');
  const [items, setItems] = useState<{ q: string; a: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [voiceOk, setVoiceOk] = useState(false);
  const recognitionRef = useRef<any>(null);

  useEffect(() => {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SR) {
      setVoiceOk(true);
      recognitionRef.current = new SR();
      recognitionRef.current.lang = 'en-IN';
      recognitionRef.current.onresult = (e: any) => setQ(e.results[0][0].transcript);
    }
  }, []);

  const doAsk = async (questionText: string) => {
    setQ(''); setBusy(true);
    setItems(prev => [...prev, { q: questionText, a: '…' }]);
    try {
      const { answer } = await api<{ answer: string }>('/matches/demo/ask', { body: { question: questionText } });
      setItems(prev => prev.map((it, i) => i === prev.length - 1 ? { ...it, a: answer } : it));
    } catch (e: any) {
      setItems(prev => prev.map((it, i) => i === prev.length - 1 ? { ...it, a: `Sorry — ${e.message}` } : it));
    } finally { setBusy(false); }
  };
  const ask = (question?: string) => {
    const questionText = (question ?? q).trim();
    if (!questionText) return;
    if (!token) { useStore.getState().requireAuth(() => doAsk(questionText)); return; }
    void doAsk(questionText);
  };

  return (
    <section className="card p-4" aria-label="Ask the match">
      <h2 className="font-display text-lg font-bold flex items-center gap-2 sec-title"><HelpCircle size={18} className="text-[#8b93b8]" /> Ask the match</h2>
      <p className="text-xs text-[#8b93b8] mt-1">Answers come only from live match data.</p>
      <div className="flex flex-wrap gap-2 mt-3">
        {['Who is the top scorer?', 'What is the current score?', 'What is the run rate?', 'How many boundaries?'].map(s => (
          <button key={s} onClick={() => setQ(s)} className="text-xs rounded-full border border-white/10 bg-white/5 px-3 py-1.5 hover:border-[#FFB000]/50">{s}</button>
        ))}
      </div>
      <div className="mt-3 space-y-2 max-h-[40vh] overflow-y-auto">
        {items.map((it, i) => (
          <div key={i} className="space-y-1">
            <div className="text-sm font-semibold text-right text-[#8b93b8]">{it.q}</div>
            <div className="text-sm bg-white/5 border border-white/10 rounded-2xl rounded-tr-sm px-3.5 py-2.5">{it.a}</div>
          </div>
        ))}
      </div>
      <form onSubmit={e => { e.preventDefault(); ask(); }} className="flex gap-2 mt-3">
        <input value={q} onChange={e => setQ(e.target.value)} maxLength={300}
          placeholder="e.g. How many wickets have fallen?" aria-label="Ask a question"
          className="flex-1 rounded-xl bg-white/5 border border-white/10 px-3 py-2.5 text-sm outline-none focus:border-[#FFB000]/60" />
        {voiceOk && (
          <button type="button" onClick={() => recognitionRef.current?.start()}
            className="rounded-xl border border-white/10 px-3 text-lg" aria-label="Voice input" title="Speak">🎤</button>
        )}
        <button type="submit" disabled={busy} className="btn-accent rounded-xl px-4 text-sm">
          Ask
        </button>
      </form>
    </section>
  );
}

/* ---------- tab bar ---------- */
const TABS: { id: Tab; label: string; icon: any }[] = [
  { id: 'live', label: 'Live', icon: Zap },
  { id: 'scorecard', label: 'Scorecard', icon: LayoutList },
  { id: 'predict', label: 'Predict', icon: Trophy },
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'ask', label: 'Ask', icon: HelpCircle },
];
export function TabBar() {
  const tab = useStore(s => s.tab);
  const set = useStore(s => s.set);
  return (
    <nav className="tabbar md:hidden" aria-label="Sections">
      {TABS.map(t => (
        <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => set({ tab: t.id })} aria-current={tab === t.id ? 'page' : undefined}>
          <t.icon size={20} /><span>{t.label}</span>
        </button>
      ))}
    </nav>
  );
}
export function DesktopTabs() {
  const tab = useStore(s => s.tab);
  const set = useStore(s => s.set);
  return (
    <div className="hidden md:flex gap-2 mb-4" role="tablist">
      {TABS.map(t => (
        <button key={t.id} role="tab" aria-selected={tab === t.id}
          onClick={() => set({ tab: t.id })}
          className={`flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold border ${tab === t.id ? 'bg-[#17205C] border-[#FFB000]/50 text-[#FFB000]' : 'border-white/10 text-[#8b93b8] hover:text-white'}`}>
          <t.icon size={16} />{t.label}
        </button>
      ))}
    </div>
  );
}
