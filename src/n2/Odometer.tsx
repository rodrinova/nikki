import { useEffect, useRef, useState } from 'react';
import { inVT } from '@/ui/vt';

/**
 * Números que rolam como um contador mecânico: cada algarismo roda até ao seu valor, com um pequeno atraso da
 * direita para a esquerda, na largura normal da letra. Ao aparecer rola a partir de zeros; quando o valor muda, cada
 * algarismo roda do que era para o novo (as casas contam-se da direita, por isso 98 → 102 não as baralha).
 * Numa transição partilhada o número chega já feito. `inline` usa a letra de quem o rodeia.
 * Para os leitores de ecrã, o número inteiro.
 */
export function Odometer({ value, className, inline }: { value: string; className?: string; inline?: boolean }) {
  const carried = useRef(inVT());
  const [shown, setShown] = useState(() => (carried.current ? value : value.replace(/\d/g, '0')));
  useEffect(() => {
    if (carried.current) { carried.current = false; setShown(value); return; }
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setShown(value)));
    return () => cancelAnimationFrame(id);
  }, [value]);
  const chars = [...value], prev = [...shown];
  const off = prev.length - chars.length; // alinha pela direita
  const cls = ['odo', inline && 'inl', className].filter(Boolean).join(' ');
  return (
    <span className={cls} aria-label={value} role="text">
      {chars.map((ch, k) => {
        const r = chars.length - k; // posição a contar da direita: estável entre valores
        if (!/\d/.test(ch)) return <span key={`x${r}`} className="odo-x" aria-hidden="true">{ch}</span>;
        const was = prev[k + off] ?? '';
        const d = shown === value ? Number(ch) : /\d/.test(was) ? Number(was) : 0;
        return (
          <span key={`d${r}`} className="odo-c" aria-hidden="true" style={{ ['--d' as string]: d, ['--k' as string]: r }}>
            <span className="odo-w">{ch}</span>
            <span className="odo-s">{'0123456789'.split('').map((n) => <span key={n}>{n}</span>)}</span>
          </span>
        );
      })}
    </span>
  );
}
