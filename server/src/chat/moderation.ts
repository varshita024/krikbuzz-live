import { llmComplete, withPurpose } from '../llm/provider.js';

// Local blocklist first (EN/HI/Hinglish/KN, incl. spaced & symbol-swapped spellings).
const RAW = [
  'kill yourself', 'kys', 'chutiya', 'chutiye', 'madarchod', 'madarchode', 'bhosdike', 'bhosdi', 'bhenchod', 'bhenchode',
  'randi', 'harami', 'go to hell', 'fuck', 'fucker', 'shit', 'bitch', 'slut', 'rape', 'nude', 'porn', 'sex',
  'mc', 'bc', 'behenchod', 'chodu', 'gaand', 'gand', 'lund', 'laude', 'lavde', 'kutti', 'kutte', 'haramkhor',
  'bewakoof', 'kamina', 'kameena', 'chammi', 'chut', 'chutiyapa', 'jhatu', 'jhant', 'sala', 'saala', 'saali',
  'madar', 'chutiya', 'bhosda', 'bhosdiwala', 'randi ka', 'kutta', 'kutiya', 'badtameez',
];

// normalize: lowercase, strip common symbol swaps & leet, collapse spaces
function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[@4$5!1|]/g, 'a')
    .replace(/[0]/g, 'o')
    .replace(/3/g, 'e')
    .replace(/\$/g, 's')
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const PATTERNS = RAW.map(w => {
  const spaced = w.split('').join('[\\s._*-]*');
  return new RegExp(`(^|[^a-z])${spaced}([^a-z]|$)`, 'i');
});

export function blocklistHit(text: string): boolean {
  const n = normalize(text);
  for (const p of PATTERNS) if (p.test(n)) return true;
  return false;
}

/** Returns null if allowed, reason string if blocked. LLM timeout 1.5s; blocklist decides if LLM down. */
export async function moderate(text: string): Promise<{ ok: boolean; reason?: string }> {
  if (blocklistHit(text)) return { ok: false, reason: 'abuse' };
  const out = await withPurpose('moderate', () => llmComplete(
    `Moderate this live cricket chat message. Reply exactly ALLOW or BLOCK. BLOCK only for abuse, hate, harassment, spam or sexual content. Banter and rivalry = ALLOW.\nMESSAGE: ${text.slice(0, 280)}`,
    { maxTokens: 5, temperature: 0, timeoutMs: 1500 },
  ));
  if (out && /^BLOCK/i.test(out.trim())) return { ok: false, reason: 'abuse' };
  return { ok: true };
}
