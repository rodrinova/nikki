// Uma linha de fatura de supermercado como está no talão: embalagem (2 × 125 g, 1 × 1,5 l, 0,734 kg ao peso),
// marca, preço por unidade/kg/l, desconto e família (Peixe, Laticínios e ovos…). Daqui sai também a quantidade simples (kg, l ou un) para o consumo por mês.

import { familyOf, type Family } from './families';

export type PackUnit = 'g' | 'kg' | 'ml' | 'cl' | 'l' | 'un';
export interface ReadLine {
  raw?: string | null; product: string; name?: string | null; brand?: string | null;
  pack_count?: number | null; pack_size?: number | null; pack_unit?: PackUnit | null;
  price?: number | null; unit_price?: number | null; unit_price_per?: 'un' | 'kg' | 'l' | null; discount?: number | null; family?: string | null;
}
export interface SavedLine {
  product: string; name: string | null; brand: string | null; qty: number; unit: 'kg' | 'l' | 'un';
  pack_count: number | null; pack_size: number | null; pack_unit: PackUnit | null;
  price: number | null; unit_price: number | null; unit_price_per: 'un' | 'kg' | 'l' | null; discount: number | null; raw: string | null; family: Family;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r2 = (n: number) => Math.round(n * 100) / 100;
const pos = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null);
const cut = (s: unknown, n: number) => (typeof s === 'string' && s.trim() ? s.trim().slice(0, n) : null);
const UNITS: PackUnit[] = ['g', 'kg', 'ml', 'cl', 'l', 'un'];

/** A quantidade total em kg, l ou unidades: 2 × 125 g = 0,25 kg; 6 × 1,5 l = 9 l; 3 × 1 un = 3 un. */
export function totalQty(count: number, size: number, unit: PackUnit): { qty: number; unit: 'kg' | 'l' | 'un' } {
  const t = count * size;
  if (unit === 'g') return { qty: r3(t / 1000), unit: 'kg' };
  if (unit === 'kg') return { qty: r3(t), unit: 'kg' };
  if (unit === 'ml') return { qty: r3(t / 1000), unit: 'l' };
  if (unit === 'cl') return { qty: r3(t / 100), unit: 'l' };
  if (unit === 'l') return { qty: r3(t), unit: 'l' };
  return { qty: r3(t), unit: 'un' };
}

/** Limpa uma linha lida (null se não serve). Sem embalagem, conta como 1 unidade. */
export function cleanLine(i: ReadLine): SavedLine | null {
  const product = cut(i.product, 60);
  if (!product) return null;
  const pu = i.pack_unit && UNITS.includes(i.pack_unit) ? i.pack_unit : null;
  const count = pos(i.pack_count) ?? 1, size = pos(i.pack_size) ?? (pu ? null : 1);
  const q = pu && size ? totalQty(count, size, pu) : { qty: r3(count), unit: 'un' as const };
  if (!(q.qty > 0)) return null;
  const per = i.unit_price_per && ['un', 'kg', 'l'].includes(i.unit_price_per) ? i.unit_price_per : null;
  return {
    product, name: cut(i.name, 80), brand: cut(i.brand, 40), qty: q.qty, unit: q.unit,
    pack_count: pu ? r3(count) : null, pack_size: pu && size ? r3(size) : null, pack_unit: pu && size ? pu : null,
    price: typeof i.price === 'number' && Number.isFinite(i.price) ? r2(i.price) : null,
    unit_price: pos(i.unit_price) !== null ? r2(i.unit_price as number) : null, unit_price_per: pos(i.unit_price) !== null ? per : null,
    discount: pos(i.discount) !== null ? r2(i.discount as number) : null, raw: cut(i.raw, 120),
    family: familyOf(i.family) ?? 'Mercearia',
  };
}

const num = (n: number) => String(n).replace('.', ',');
/** Como se mostra: «2 × 125 g», «1,5 l», «0,734 kg», «3 un». */
export function packLabel(l: { pack_count?: number | string | null; pack_size?: number | string | null; pack_unit?: string | null; qty?: number | string | null; unit?: string | null }): string {
  const c = Number(l.pack_count), s = Number(l.pack_size);
  if (l.pack_unit && s > 0) {
    if (l.pack_unit === 'un') return `${num(c > 0 ? c * s : s)} un`;
    return c > 1 ? `${num(c)} × ${num(s)} ${l.pack_unit}` : `${num(s)} ${l.pack_unit}`;
  }
  const q = Number(l.qty);
  return q > 0 ? `${num(q)} ${l.unit ?? 'un'}` : '';
}
