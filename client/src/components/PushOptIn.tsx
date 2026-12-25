import { useEffect, useState } from 'react';
import { Bell, BellOff, BellRing } from 'lucide-react';
import { useStore } from '../store';
import { api } from '../lib/api';

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64);
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}

export function PushOptIn() {
  const token = useStore(s => s.token);
  const [state, setState] = useState<'hidden' | 'off' | 'on' | 'busy'>('hidden');

  useEffect(() => {
    if (!token) { setState('hidden'); return; }
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      setState('hidden');
      return;
    }
    api<{ key: string | null }>('/push/vapid-key')
      .then(async r => {
        if (!r.key) return setState('hidden');
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription();
        setState(sub ? 'on' : 'off');
      })
      .catch(() => setState('hidden'));
  }, [token]);

  if (state === 'hidden') return null;

  async function enable() {
    setState('busy');
    try {
      const { key } = await api<{ key: string }>('/push/vapid-key');
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { setState('off'); return; }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(key) as BufferSource,
      });
      const json = sub.toJSON();
      await api('/push/subscribe', { body: { endpoint: json.endpoint, keys: json.keys } });
      setState('on');
    } catch {
      setState('off');
    }
  }

  async function disable() {
    setState('busy');
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await api('/push/unsubscribe', { body: { endpoint: sub.endpoint } }).catch(() => {});
        await sub.unsubscribe();
      }
    } finally {
      setState('off');
    }
  }

  const Icon = state === 'on' ? BellRing : state === 'busy' ? Bell : BellOff;
  return (
    <button
      onClick={state === 'on' ? disable : enable}
      disabled={state === 'busy'}
      className="p-2 rounded-full text-[#FFB000] hover:bg-white/10 transition-colors"
      aria-label={state === 'on' ? 'Wicket alerts on — tap to turn off' : 'Get wicket alerts'}
      title={state === 'on' ? 'Wicket alerts on' : 'Get wicket alerts'}
    >
      <Icon size={18} />
    </button>
  );
}
