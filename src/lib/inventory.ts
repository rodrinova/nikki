import { addDays } from './dates';
import { KINDS, type AssetKind } from './wealth';

// O inventário do património: quando um valor fica velho, quando perguntar o rendimento e quanto mudou o total.

/** Um valor com mais de 35 dias já não é «deste mês»: pede-se outro. */
export const STALE_DAYS = 35;

/** Dias entre dois dias «AAAA-MM-DD» (b − a), em hora local, sem sustos com a mudança da hora. */
export function daysBetween(a: string, b: string): number {
  const t = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
  return Math.round((t(b) - t(a)) / 86_400_000);
}

/** A idade de um valor em texto curto: «hoje», «há 3 dias», «há 2 meses». */
export function ageLabel(on: string | null, today: string): string {
  if (!on) return 'sem valor';
  const d = daysBetween(on, today);
  if (d <= 0) return 'hoje';
  if (d === 1) return 'ontem';
  if (d < 45) return `há ${d} dias`;
  const m = Math.round(d / 30.4);
  return m < 12 ? `há ${m} meses` : 'há mais de um ano';
}

export const isStale = (on: string | null, today: string) => !on || daysBetween(on, today) > STALE_DAYS;

/** Tipos que não rendem juros nem têm retorno a estimar (a casa, o carro, a conta à ordem, o «outro», a cripto). */
const NO_YIELD = new Set<AssetKind>(['ordem', 'casa', 'carro', 'cripto', 'outro']);
export const yields = (kind: string) => kind in KINDS && !NO_YIELD.has(kind as AssetKind);

/**
 * Na dúvida, pergunta-se o rendimento: um tipo que costuma render, com 0% escrito e nunca confirmado
 * (ex.: uma conta remunerada importada sem taxa).
 */
export const needsRate = (a: { kind: string; expected_return: number | string; return_set_at?: string | null }) =>
  yields(a.kind) && Number(a.expected_return) === 0 && !a.return_set_at;

/** Rendimentos para escolher num toque. */
export const RATE_CHOICES = [0, 1.5, 2.5, 3.5, 5, 8];

/**
 * Quanto mudou o total desde há ~um mês: compara o último ponto com o último ponto até `days` dias antes dele.
 * Null sem história suficiente.
 */
export function changeSince(points: { on: string; v: number }[], days = 30): { delta: number; since: string } | null {
  if (points.length < 2) return null;
  const last = points[points.length - 1];
  const cut = addDays(last.on, -days);
  let base: { on: string; v: number } | null = null;
  for (const p of points) { if (p.on > cut) break; base = p; }
  if (!base) return null;
  return { delta: last.v - base.v, since: base.on };
}

/** As quatro famílias da lista de contas. */
export type Family = 'contas' | 'garantida' | 'investimentos' | 'bens';
export const FAMILY_NAME: Record<Family, string> = { contas: 'Contas', garantida: 'Poupança garantida', investimentos: 'Investimentos', bens: 'Bens' };
export function familyOfKind(kind: string): Family {
  if (kind === 'ordem' || kind === 'remunerada') return 'contas';
  if (kind === 'prazo' || kind === 'aforro' || kind === 'monetario') return 'garantida';
  if (kind === 'casa' || kind === 'carro' || kind === 'imovel') return 'bens';
  return 'investimentos';
}
export const FAMILY_ORDER: Family[] = ['contas', 'garantida', 'investimentos', 'bens'];

/** Nome comparável: sem acentos, minúsculas, só letras e números. */
export const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Uma linha lida de um print: a que conta pertence. Usa a escolha do Claude se for válida; senão procura um nome
 * igual ou contido (o nome da conta no texto do print, ou um texto quase do tamanho do nome). Null quando não há correspondência clara.
 */
export function matchAccount(line: { label: string; match: string | null }, accounts: { id: string; name: string }[]): string | null {
  if (line.match && accounts.some((a) => a.id === line.match)) return line.match;
  const l = norm(line.label);
  if (!l) return null;
  const hits = accounts.filter((a) => { const n = norm(a.name); return n === l || (n.length >= 4 && l.includes(n)) || (l.length >= 4 && l.length >= n.length * 0.6 && n.includes(l)); });
  return hits.length === 1 ? hits[0].id : null;
}

/**
 * Um valor escrito como no banco: «12 345,67 €», «12.345,67», «12345.6», «0». Devolve euros com 2 casas («12345.67»),
 * ou null. Ao contrário das despesas, aceita zero (uma conta que ficou vazia).
 */
export function parseBalance(s: string): string | null {
  let t = s.replace(/[\s €]/g, '');
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const [i, f = ''] = t.split('.');
  return `${Number(i)}.${(f + '00').slice(0, 2)}`;
}
