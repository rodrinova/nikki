import { useLayoutEffect, useRef, type RefObject } from 'react';

const still = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const EASE = 'cubic-bezier(.16,1,.3,1)';

/**
 * Altura suave em todos os «ver mais» (<details>) da app: em vez de saltar, a caixa cresce ou encolhe até ao tamanho
 * certo. Liga-se uma vez, no arranque. Com «reduzir movimento», abre e fecha como sempre.
 */
export function smoothDetails() {
  if (typeof document === 'undefined') return;
  document.addEventListener('click', (e) => {
    const s = (e.target as Element | null)?.closest?.('summary');
    const d = s?.parentElement;
    if (!s || !(d instanceof HTMLDetailsElement) || s !== d.querySelector(':scope > summary') || still() || !d.animate) return;
    e.preventDefault();
    const running = d.getAnimations().find((a) => a.id === 'h');
    const from = d.getBoundingClientRect().height;
    running?.cancel();
    const opening = running ? d.dataset.h !== 'open' : !d.open;
    d.open = opening;
    const to = d.getBoundingClientRect().height;
    d.open = true; // o conteúdo fica à vista enquanto encolhe
    d.dataset.h = opening ? 'open' : 'close';
    d.style.overflow = 'hidden';
    const a = d.animate({ height: [`${from}px`, `${to}px`] }, { duration: opening ? 360 : 280, easing: EASE, id: 'h' });
    a.onfinish = () => { if (!opening) d.open = false; d.style.overflow = ''; delete d.dataset.h; };
    a.oncancel = () => { d.style.overflow = ''; };
  });
}

/**
 * Listas que deslizam: quando um item entra, sai ou muda de sítio, os outros escorregam para o lugar novo em vez de
 * saltar (a técnica FLIP). Marca-se cada item com `data-flip="<id>"` dentro do elemento de `ref` (pode haver
 * grupos com itens lá dentro).
 */
export function useFlip(ref: RefObject<HTMLElement | null>) {
  const last = useRef<Map<string, number> | null>(null);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const els = [...root.querySelectorAll<HTMLElement>('[data-flip]')];
    els.forEach((el) => el.getAnimations().forEach((a) => { if (a.id === 'flip') a.finish(); }));
    // Cada item mede-se a partir do item que o contém (ou da lista): um grupo que desce leva os seus consigo.
    const base = (el: HTMLElement) => (el.parentElement?.closest<HTMLElement>('[data-flip]') ?? root).getBoundingClientRect().top;
    const now = new Map(els.map((el) => [el.dataset.flip!, el.getBoundingClientRect().top - base(el)]));
    const before = last.current;
    last.current = now;
    if (!before || still() || !root.animate) return;
    for (const el of els) {
      const k = el.dataset.flip!, y = now.get(k)!, was = before.get(k);
      if (was === undefined)
        el.animate([{ opacity: 0, transform: 'translateY(-6px) scale(.98)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: EASE, id: 'flip' });
      else if (Math.abs(was - y) > 1) el.animate([{ transform: `translateY(${was - y}px)` }, { transform: 'none' }], { duration: 460, easing: 'cubic-bezier(.3,1.25,.5,1)', id: 'flip' });
    }
  });
}
