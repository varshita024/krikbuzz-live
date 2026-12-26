import { useEffect, useState } from 'react';
import { useStore } from '../store';
import { api, ApiError } from '../lib/api';
import type { User } from '@krikbuzz/shared';
import { X, Eye, EyeOff } from 'lucide-react';

function logout() {
  localStorage.removeItem('kb_token'); localStorage.removeItem('kb_user');
  useStore.getState().set({ token: null, user: null });
}

export function AuthModal() {
  const open = useStore(s => s.authOpen);
  const set = useStore(s => s.set);
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPw, setShowPw] = useState(false);

  useEffect(() => { if (open) { setErr(''); setPassword(''); setShowPw(false); } }, [open, mode]);

  if (!open) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      const body = mode === 'signup' ? { email, password, name } : { email, password };
      const res = await api<{ token: string; user: User }>(`/auth/${mode}`, { body });
      localStorage.setItem('kb_token', res.token);
      localStorage.setItem('kb_user', JSON.stringify(res.user));
      set({ token: res.token, user: res.user, authOpen: false });
      const pending = useStore.getState().pendingAction;
      useStore.getState().set({ pendingAction: null });
      pending?.();
    } catch (ex) {
      setErr(ex instanceof ApiError ? ex.message : 'Something went wrong');
    } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Sign in">
      <div className="card w-full max-w-sm p-6 relative">
        <button onClick={() => set({ authOpen: false })} className="absolute top-3 right-3 text-[#8b93b8] hover:text-white" aria-label="Close"><X size={20} /></button>
        <h2 className="font-display text-2xl font-extrabold">{mode === 'login' ? 'Welcome back' : 'Join the crowd'}</h2>
        <div className="flex gap-2 mt-4">
          {(['login', 'signup'] as const).map(m => (
            <button key={m} onClick={() => setMode(m)}
              className={`flex-1 rounded-lg py-2 text-sm font-bold border ${mode === m ? 'border-[#FFB000]/60 bg-[#FFB000]/10 text-[#FFB000]' : 'border-white/10 text-[#8b93b8]'}`}>
              {m === 'login' ? 'Log in' : 'Sign up'}
            </button>
          ))}
        </div>
        <form onSubmit={submit} className="mt-4 space-y-3">
          {mode === 'signup' && (
            <input value={name} onChange={e => setName(e.target.value)} placeholder="Display name" required maxLength={40}
              className="w-full rounded-xl bg-white/5 border border-white/10 px-3 py-2.5 text-sm outline-none focus:border-[#FFB000]/60" />
          )}
          <input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="Email" required
            className="w-full rounded-xl bg-white/5 border border-white/10 px-3 py-2.5 text-sm outline-none focus:border-[#FFB000]/60" />
          <div className="relative">
            <input type={showPw ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} placeholder="Password (min 6 characters)" required minLength={6}
              className="w-full rounded-xl bg-white/5 border border-white/10 px-3 py-2.5 pr-11 text-sm outline-none focus:border-[#FFB000]/60" />
            <button type="button" onClick={() => setShowPw(v => !v)} aria-label={showPw ? 'Hide password' : 'Show password'}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-[#8b93b8] hover:text-white">
              {showPw ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
          {mode === 'signup' && password.length > 0 && (
            <ul className="text-[11px] space-y-0.5 -mt-1" aria-label="Password requirements">
              <li className={password.length >= 6 ? 'text-[#0F7A4F]' : 'text-[#8b93b8]'}>{password.length >= 6 ? '✓' : '○'} At least 6 characters</li>
              <li className={/[A-Za-z]/.test(password) && /\d/.test(password) ? 'text-[#0F7A4F]' : 'text-[#8b93b8]'}>{/[A-Za-z]/.test(password) && /\d/.test(password) ? '✓' : '○'} Recommended: mix of letters and numbers</li>
            </ul>
          )}
          {err && <p className="text-xs text-[#fda4af]" role="alert">{err}</p>}
          <button type="submit" disabled={busy}
            className="w-full rounded-xl bg-[#17205C] border border-[#FFB000]/50 text-[#FFB000] font-bold py-2.5 text-sm disabled:opacity-40">
            {busy ? '…' : mode === 'login' ? 'Log in' : 'Create account'}
          </button>
        </form>
        <p className="text-[11px] text-[#8b93b8] mt-3 text-center">Signed-out fans can watch everything — sign in to predict, chat and ask.</p>
      </div>
    </div>
  );
}

export function UserChip() {
  const user = useStore(s => s.user);
  const set = useStore(s => s.set);
  if (!user) {
    return <button onClick={() => set({ authOpen: true })} className="pill live" style={{ cursor: 'pointer' }}>Sign in</button>;
  }
  return (
    <div className="flex items-center gap-2">
      <span className="pill live">{user.name}</span>
      <button onClick={logout} className="text-[11px] text-[#8b93b8] hover:text-white underline">out</button>
    </div>
  );
}
