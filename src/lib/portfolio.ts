import { norm } from './inventory';

// A carteira: as posições dentro das contas (cada ETF, ação ou cripto numa plataforma), juntas por ativo.
// Valores em euros (números), como vêm da base de dados.

export type PosKind = 'etf' | 'acoes' | 'cripto' | 'fundos' | 'obrigacoes' | 'ppr' | 'garantido' | 'salvados' | 'outro';
export const POS_KIND: Record<PosKind, string> = { etf: 'ETF', acoes: 'Ações', cripto: 'Cripto', fundos: 'Fundos', obrigacoes: 'Obrigações', ppr: 'PPR', garantido: 'Poupança garantida', salvados: 'Salvados', outro: 'Outros' };

/**
 * Contas que entram na carteira inteiras, como um ativo só (não têm posições lá dentro): os certificados, depósitos a
 * prazo e fundos monetários (poupança garantida), o PPR e os salvados. Null para as outras.
 */
export function wholeKind(assetKind: string, id?: string): PosKind | null {
  if (id === 'salvados') return 'salvados';
  if (assetKind === 'aforro' || assetKind === 'prazo' || assetKind === 'monetario') return 'garantido';
  if (assetKind === 'ppr') return 'ppr';
  return null;
}
export const posKind = (k: string): PosKind => (k in POS_KIND ? (k as PosKind) : 'outro');

const ISIN = /^[A-Z]{2}[A-Z0-9]{9}\d$/;
export const cleanIsin = (s: string | null | undefined) => { const t = (s ?? '').toUpperCase().replace(/\s/g, ''); return ISIN.test(t) ? t : null; };
export const cleanTicker = (s: string | null | undefined) => { const t = (s ?? '').toUpperCase().replace(/[^A-Z0-9.\-]/g, '').replace(/\.[A-Z]{1,3}$/, ''); return t.length >= 1 && t.length <= 12 ? t : null; };

/** A chave de um ativo: o ISIN, senão o ticker, senão o nome (sem acentos nem maiúsculas). */
export function secKey(s: { isin?: string | null; ticker?: string | null; name: string }): string {
  const i = cleanIsin(s.isin); if (i) return `isin:${i}`;
  const t = cleanTicker(s.ticker); if (t) return `tk:${t}`;
  return `nm:${norm(s.name)}`;
}

export interface HoldingRow { id: string; asset_id: string; key: string; name: string; isin: string | null; ticker: string | null; kind: string }
export interface HoldingSnap { holding_id: string; on_date: string; value: number | string; cost: number | string | null; qty?: number | string | null }
export interface Position { holding: HoldingRow; asset_id: string; on: string; value: number; cost: number | null }

/**
 * As posições de hoje de cada conta: as do último dia em que a conta teve posições registadas. Uma posição que não
 * apareceu nesse dia (vendida, ou fora do último print) deixa de contar.
 */
export function currentPositions(holdings: HoldingRow[], snaps: HoldingSnap[]): Position[] {
  const byId = new Map(holdings.map((h) => [h.id, h]));
  const lastOfAsset = new Map<string, string>();
  const lastOfHolding = new Map<string, HoldingSnap>();
  for (const s of snaps) {
    const h = byId.get(s.holding_id); if (!h) continue;
    if ((lastOfAsset.get(h.asset_id) ?? '') < s.on_date) lastOfAsset.set(h.asset_id, s.on_date);
    const c = lastOfHolding.get(s.holding_id);
    if (!c || c.on_date < s.on_date) lastOfHolding.set(s.holding_id, s);
  }
  const out: Position[] = [];
  for (const [hid, s] of lastOfHolding) {
    const h = byId.get(hid)!;
    if (s.on_date !== lastOfAsset.get(h.asset_id)) continue;
    out.push({ holding: h, asset_id: h.asset_id, on: s.on_date, value: Number(s.value), cost: s.cost === null || s.cost === undefined ? null : Number(s.cost) });
  }
  return out;
}

export interface Perf { value: number; cost: number | null; gain: number | null; pct: number | null; covered: number }
/** Valor, custo e ganho de um conjunto de posições. O ganho só conta onde se sabe o custo (covered: a parte do valor). */
export function perf(ps: { value: number; cost: number | null }[]): Perf {
  const value = ps.reduce((t, p) => t + p.value, 0);
  const known = ps.filter((p) => p.cost !== null);
  if (!known.length) return { value, cost: null, gain: null, pct: null, covered: 0 };
  const cost = known.reduce((t, p) => t + p.cost!, 0), kv = known.reduce((t, p) => t + p.value, 0);
  return { value, cost, gain: kv - cost, pct: cost > 0 ? (kv - cost) / cost : null, covered: value > 0 ? kv / value : 0 };
}

export interface Group { key: string; name: string; kind: PosKind; isin: string | null; ticker: string | null; items: Position[]; perf: Perf }

/**
 * Junta o mesmo ativo de plataformas diferentes. Primeiro pelo ISIN; uma posição sem ISIN junta-se a outra com ISIN
 * se tiver o mesmo ticker ou o mesmo nome.
 */
export function groupBySecurity(ps: Position[]): Group[] {
  const alias = new Map<string, string>();
  for (const p of ps) {
    const i = cleanIsin(p.holding.isin); if (!i) continue;
    const t = cleanTicker(p.holding.ticker);
    if (t && !alias.has(`tk:${t}`)) alias.set(`tk:${t}`, `isin:${i}`);
    alias.set(`nm:${norm(p.holding.name)}`, `isin:${i}`);
  }
  const resolve = (p: Position) => {
    const k = secKey(p.holding);
    if (k.startsWith('isin:')) return k;
    const t = cleanTicker(p.holding.ticker);
    return (t && alias.get(`tk:${t}`)) || alias.get(`nm:${norm(p.holding.name)}`) || k;
  };
  const by = new Map<string, Position[]>();
  for (const p of ps) { const k = resolve(p); by.set(k, [...(by.get(k) ?? []), p]); }
  return [...by].map(([key, items]) => {
    // O nome mais curto que não seja só o ticker costuma ser o mais legível.
    const names = items.map((p) => p.holding.name).sort((a, b) => a.length - b.length);
    const best = names.find((n) => n.length > 5) ?? names[0];
    return {
      key, name: best, kind: posKind(items[0].holding.kind),
      isin: items.map((p) => cleanIsin(p.holding.isin)).find(Boolean) ?? null,
      ticker: items.map((p) => cleanTicker(p.holding.ticker)).find(Boolean) ?? null,
      items: [...items].sort((a, b) => b.value - a.value), perf: perf(items),
    };
  }).sort((a, b) => b.perf.value - a.perf.value);
}

/** O peso de cada tipo na carteira (ETF, ações, cripto…), do maior para o menor. */
export function byKind(ps: Position[]): { kind: PosKind; value: number }[] {
  const m = new Map<PosKind, number>();
  for (const p of ps) { const k = posKind(p.holding.kind); m.set(k, (m.get(k) ?? 0) + p.value); }
  return [...m].map(([kind, value]) => ({ kind, value })).sort((a, b) => b.value - a.value);
}

/** O que o print traz de uma posição, já limpo: o custo calcula-se pelo ganho quando só vem o ganho. */
export function cleanPosition(p: { name?: unknown; isin?: unknown; ticker?: unknown; kind?: unknown; value?: unknown; cost?: unknown; gain?: unknown; qty?: unknown }) {
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  const value = num(p.value), name = typeof p.name === 'string' ? p.name.trim().slice(0, 80) : '';
  if (value === null || value < 0 || !name) return null;
  let cost = num(p.cost);
  const gain = num(p.gain);
  if (cost === null && gain !== null) cost = value - gain;
  if (cost !== null && cost < 0) cost = null;
  const r2 = (x: number) => Math.round(x * 100) / 100;
  return {
    name, isin: cleanIsin(typeof p.isin === 'string' ? p.isin : null), ticker: cleanTicker(typeof p.ticker === 'string' ? p.ticker : null),
    kind: posKind(typeof p.kind === 'string' ? p.kind : 'outro'), value: r2(value), cost: cost === null ? null : r2(cost), qty: num(p.qty),
  };
}
export type ReadPosition = NonNullable<ReturnType<typeof cleanPosition>>;
