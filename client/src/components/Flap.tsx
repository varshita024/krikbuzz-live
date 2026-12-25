import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';

/** Split-flap digit: only digits that change flip. */
export function FlapDigit({ char, delay = 0 }: { char: string; delay?: number }) {
  const [flipping, setFlipping] = useState(false);
  const prev = useRef(char);
  useEffect(() => {
    if (prev.current !== char) {
      prev.current = char;
      setFlipping(true);
      const t = setTimeout(() => setFlipping(false), 300);
      return () => clearTimeout(t);
    }
  }, [char]);
  return (
    <span className={`flap-tile ${flipping ? 'flip' : ''}`} style={{ animationDelay: `${delay}ms` }} aria-hidden="true">
      {char}
    </span>
  );
}

export function FlapNumber({ value, className = '' }: { value: string | number; className?: string }) {
  const chars = String(value).split('');
  return (
    <span className={`inline-flex gap-[3px] ${className}`} role="text" aria-label={String(value)}>
      {chars.map((c, i) => <FlapDigit key={i} char={c} delay={i * 40} />)}
    </span>
  );
}

export function MomentOverlay({ ballKey, type }: { ballKey: number; type: 'four' | 'six' | 'wicket' | null }) {
  const [show, setShow] = useState(false);
  const prev = useRef(ballKey);
  useEffect(() => {
    if (type && ballKey !== prev.current) {
      prev.current = ballKey;
      setShow(true);
      const t = setTimeout(() => setShow(false), 1100);
      return () => clearTimeout(t);
    }
  }, [ballKey, type]);
  return (
    <AnimatePresence>
      {show && type && (
        <motion.div
          className={`moment-sweep ${type === 'wicket' ? 'wicket-wash' : ''}`}
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          aria-hidden="true"
        />
      )}
    </AnimatePresence>
  );
}
