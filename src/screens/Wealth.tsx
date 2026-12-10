import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { store } from '@/lib/store';
import { useSession } from '@/data/session';
import { useHouse, type AssetRow, type IncomeEntryRow, type IncomeRow } from '@/data/house';
import { useWealth, type Wealth as W, type WealthView } from '@/data/wealth';
import { useOverlays } from '@/ui/overlays';
import { Icon } from '@/ui/Icon';
import { How, Year } from '@/ui/Year';
import { U, eur, parseAmount, toU } from '@/lib/money';
import { monthKey, monthName, todayStr } from '@/lib/dates';
import { shortDate } from '@/lib/admin';
import { KINDS, netSeries, WHERE, entriesByMonth, fundCheck, liqOf, sourceMonthly, vacationUntil, type AssetKind, type FundRole } from '@/lib/wealth';
import { Top, Hint } from './Home';
import { Arc } from '@/ui/Arc';
import { TimeChart } from '@/ui/TimeChart';
import { Odometer } from '@/n2/Odometer';
import { byKind, currentPositions, groupBySecurity, perf, POS_KIND, secKey, wholeKind, type Group, type PosKind, type Position, type ReadPosition } from '@/lib/portfolio';
import { FAMILY_NAME, FAMILY_ORDER, RATE_CHOICES, ageLabel, changeSince, familyOfKind, isStale, matchAccount, needsRate, norm, parseBalance, yields } from '@/lib/inventory';

// Património: a saúde financeira da família e quantos meses vive do que tem. Regras em docs/CALCULOS.md, secção 6.

const money = (u: number) => `${eur(u, 0)} €`;
/** Euros (número) em texto; com sinal para ganhos e perdas. */
const eu = (n: number) => money(Math.round(n * 100) * 1000);
const signed = (n: number) => `${n >= 0 ? '+' : '−'}${eu(Math.abs(n))}`;
const pct1 = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1).replace('.', ',')}%`;
/** Meses livres com uma casa decimal, sempre para baixo (1,97 → 1,9): nunca prometer mais do que há. */
const fm1 = (v: number) => (Math.floor(Math.min(12, v) * 10 + 1e-9) / 10).toFixed(1).replace('.', ',');
const ROLE: Record<FundRole, string> = { emergency: 'Fundo de emergência', cushion: 'Fundo para imprevistos' };
const RETURN: Record<AssetKind, number> = { ordem: 0, remunerada: 2, prazo: 2.5, aforro: 2.5, monetario: 2.5, obrigacoes: 3, fundos: 5, etf: 6, acoes: 7, cripto: 0, ppr: 4, imovel: 4, outro: 0, casa: 0, carro: 0 };
const INCOME: Record<IncomeRow['kind'], [string, number]> = { salario: ['Salário', 14], alimentacao: ['Subsídio de alimentação', 11], complemento: ['Complemento', 12], outro: ['Outro', 12] };

function useOwner() {
  const { me, partner } = useSession();
  return (id: string | null) => (id === null ? (partner ? 'dos dois' : 'da casa') : id === me?.id ? 'teu' : id === partner?.id ? `de ${partner.name}` : '—');
}

/** A vista (casal ou eu) fica lembrada entre o ecrã principal e as páginas do Património. */
function useView(): [WealthView, (v: WealthView) => void] {
  const [v, setV] = useState<WealthView>(() => (store.get('nikki_wealth_view') === 'eu' ? 'eu' : 'casa'));
  return [v, (x) => { setV(x); store.set('nikki_wealth_view', x); }];
}
function ViewSeg({ view, setView }: { view: WealthView; setView: (v: WealthView) => void }) {
  const { partner } = useSession();
  if (!partner) return null;
  return (
    <div className="seg sm" role="group" aria-label="Vista">
      <button className="press" aria-pressed={view === 'casa'} onClick={() => setView('casa')}>Casal</button>
      <button className="press" aria-pressed={view === 'eu'} onClick={() => setView('eu')}>Eu</button>
    </div>
  );
}

/** O dia do último valor de cada conta. */
function useLastOn() {
  const { snapshots } = useHouse();
  return useMemo(() => {
    const m = new Map<string, string>();
    for (const x of snapshots.rows) if ((m.get(x.asset_id) ?? '') < x.on_date) m.set(x.asset_id, x.on_date);
    return m;
  }, [snapshots.rows]);
}

/** As contas que esta pessoa atualiza: as suas e as dos dois (as do outro, atualiza o outro). */
function useMyAccounts() {
  const { me } = useSession();
  const { assets } = useHouse();
  return assets.rows.filter((a) => !a.archived && (a.owner_id === me?.id || a.owner_id === null));
}

/**
 * Património, por esta ordem: quanto temos (e onde está), os três níveis, a saúde financeira e o que fazer a seguir.
 * O resto (contas, atualizar valores, rendimentos, meses livres) tem página própria.
 */
export function Wealth() {
  const [view, setView] = useView();
  const w = useWealth(view);
  const last = useLastOn();
  const mine = useMyAccounts();
  const today = todayStr();
  const stale = mine.filter((a) => isStale(last.get(a.id) ?? null, today)).length;
  const ask = mine.filter((a) => needsRate(a)).length;
  const accounts = w.shown.filter((a) => a.id !== 'salvados').length;
  const pf = usePortfolio(w);
  return (
    <>
      <Top title="Património" right={<ViewSeg view={view} setView={setView} />} />
      <NetWorth w={w} stale={stale} />
      <Levels w={w} />
      <Score w={w} />
      <Steps w={w} />
      <nav className="tile card rows w-nav" aria-label="Mais do Património">
        <Link className="press" to="/patrimonio/atualizar"><span className="k">Atualizar valores</span><span className={`v${stale || ask ? ' warn' : ''}`}>{stale ? `${stale} por atualizar` : ask ? `${ask} por confirmar` : 'em dia'}<Icon n="chev" s={16} /></span></Link>
        <Link className="press" to="/patrimonio/carteira"><span className="k">A carteira</span><span className="v">{pf.total ? <>{eu(pf.total)}{pf.perf.pct !== null && <span className={`gain ${pf.perf.pct >= 0 ? 'up' : 'down'}`}> {pct1(pf.perf.pct)}</span>}</> : 'por detalhar'}<Icon n="chev" s={16} /></span></Link>
        <Link className="press" to="/patrimonio/ativos"><span className="k">Contas e investimentos</span><span className="v">{accounts} {accounts === 1 ? 'conta' : 'contas'}<Icon n="chev" s={16} /></span></Link>
        <Link className="press" to="/patrimonio/rendimentos"><span className="k">Rendimentos</span><span className="v">{w.income ? `${money(w.income)}/mês` : 'por indicar'}<Icon n="chev" s={16} /></span></Link>
        <Link className="press" to="/patrimonio/livres"><span className="k">Meses livres</span><span className="v">{fm1(w.fm)} {w.fm === 1 ? 'mês' : 'meses'}<Icon n="chev" s={16} /></span></Link>
      </nav>
    </>
  );
}

const PARTS: Record<string, string> = { carteira: 'A carteira', ativos: 'Contas e investimentos', atualizar: 'Atualizar valores', rendimentos: 'Rendimentos', livres: 'Meses livres' };
// Páginas que saíram: as conquistas deram lugar aos meses livres; o plano do mês acabou.
const MOVED: Record<string, string> = { conquistas: '/patrimonio/livres', plano: '/patrimonio' };

/** As páginas do Património: cada uma com uma só coisa. */
export function WealthPart() {
  const { part = '' } = useParams();
  const [view, setView] = useView();
  const w = useWealth(view);
  const { open } = useOverlays();
  const title = PARTS[part];
  if (!title) return <Navigate to={MOVED[part] ?? '/patrimonio'} replace />;
  return (
    <>
      <Top title={title} right={part === 'atualizar' ? undefined : <ViewSeg view={view} setView={setView} />} />
      {part === 'ativos' && <>
        <div className="wbar"><span className="s">{w.casa ? 'Tudo o que têm' : 'O que é teu e dos dois'}</span><button className="tb press" onClick={() => open(<AssetSheet />)}>Juntar</button></div>
        <Assets w={w} />
        <Funds w={w} />
        <Hint>Os valores e os retornos são os que indicam. A NIKKI faz contas simples; não é o vosso gestor de conta (nem cobra comissões).</Hint>
      </>}
      {part === 'atualizar' && <Inventory />}
      {part === 'carteira' && <Portfolio w={w} />}
      {part === 'rendimentos' && <>
        <div className="wbar"><span className="s">Rendimentos {w.casa ? 'da casa' : 'teus'}</span><button className="tb press" onClick={() => open(<IncomeSheet />)}>Juntar</button></div>
        <Incomes w={w} />
      </>}
      {part === 'livres' && <Free w={w} />}
    </>
  );
}

/**
 * Os três níveis: o dinheiro que trabalha (tudo menos a casa e os carros) ao longo do tempo, pintado por níveis. Até à
 * primeira linha é o fundo de emergência (laranja-avermelhado); até à segunda, os imprevistos (laranja); acima, os investimentos.
 */
const LV = { emergency: '#E2532F', cushion: '#FF7A1F', invest: '#FFB27A' };
function Levels({ w }: { w: W }) {
  const { open } = useOverlays();
  const nav = useNavigate();
  const { snapshots } = useHouse();
  // As três camadas reais (o que está em cada fundo e o resto a render), somadas de baixo para cima, nas mesmas datas.
  const { total, layers } = useMemo(() => {
    const snaps = snapshots.rows.map((s) => ({ asset_id: s.asset_id, on_date: s.on_date, value: toU(s.value) }));
    const pick = (f: (a: W['mine'][number]) => boolean) => netSeries(w.mine.filter((a) => a.liq !== 'out' && a.id !== 'salvados' && f(a)).map((a) => ({ id: a.id, part: a.part, archived: a.archived })), snaps);
    const sE = pick((a) => a.role === 'emergency' || a.role === 'both'), sC = pick((a) => a.role === 'cushion'), sI = pick((a) => !a.role);
    const days = [...new Set([...sE, ...sC, ...sI].map((p) => p.on))].sort();
    const val = (s: { on: string; v: number }[], d: string) => { let v = 0; for (const p of s) { if (p.on > d) break; v = p.v; } return v; };
    const e = days.map((d) => ({ on: d, v: val(sE, d) }));
    const c = days.map((d, n) => ({ on: d, v: e[n].v + val(sC, d) }));
    const t = days.map((d, n) => ({ on: d, v: c[n].v + val(sI, d) }));
    return { total: t, layers: [{ points: e, color: LV.emergency }, { points: c, color: LV.cushion }, { points: t, color: LV.invest }] };
  }, [w.mine, snapshots.rows]);
  const inv = w.mine.filter((a) => !a.role && a.liq !== 'out').reduce((t, a) => t + a.mine, 0);
  const emT = w.emergencyTarget, cuT = w.cushionTarget;
  const levels = emT ? [{ v: emT, color: LV.emergency }, { v: emT + cuT, color: LV.cushion }] : [];
  const em = w.emergency.value, cu = w.cushion.value;
  const row = (k: string, c: string, n: string, v: number, t: number | null, go: () => void) => (
    <button key={k} type="button" className="lv-row press" onClick={go}>
      <i style={{ background: c }} /><span className="st2"><span>{n}</span><span className="s">{t ? (v >= t ? 'cheio' : `faltam ${money(t - v)}`) : v ? 'a render' : 'por começar'}</span></span>
      <span className="v">{money(v)}{t ? <span className="s"> de {money(t)}</span> : null}</span>
    </button>
  );
  return (
    <section className="tile pane levels" aria-label="Os três níveis" style={{ minHeight: 0 }}>
      <div className="with-hint"><span className="s">Os três níveis</span><Hint>As camadas são o que está em cada fundo; as linhas tracejadas, as metas. Primeiro enche-se o fundo de emergência ({emT ? `12 meses × ${money(w.spend!.avg)}` : '12 meses de despesa'}). Cheio, o resto vai para os imprevistos ({money(cuT)}). Com os dois cheios, investe-se. A casa e os carros não entram.</Hint></div>
      {total.length > 1 && <TimeChart points={total} fmt={money} layers={layers} levels={levels} label="Os três níveis ao longo do tempo" />}
      <div className="lv-rows">
        {row('emergency', LV.emergency, 'Emergência', em, emT, () => open(<FundSheet w={w} role="emergency" />))}
        {row('cushion', LV.cushion, 'Imprevistos', cu, cuT, () => open(<FundSheet w={w} role="cushion" />))}
        {row('invest', LV.invest, 'Investimentos', inv, null, () => nav('/patrimonio/carteira'))}
      </div>
    </section>
  );
}

/** Um copo aberto: o cartão do fundo (contas, meta, onde guardar). */
function FundSheet({ w, role }: { w: W; role: FundRole }) {
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}><FundCard w={w} role={role} /></div>;
}

function Score({ w }: { w: W }) {
  const s = w.score;
  return (
    <section className="tile pane hs" aria-label="Saúde financeira">
      <div className="pane-top"><span className="s">Saúde financeira{w.casa ? '' : ' · tu'}</span><span className="lvl">{s.level}</span></div>
      <Arc value={s.total} label={`Saúde financeira: ${s.total} de 100, ${s.level}`} />
      <p className="s">{s.next ? `${s.next.need === 1 ? 'Falta 1 ponto' : `Faltam ${s.next.need} pontos`} para «${s.next.name}».` : 'O nível mais alto. Agora é só manter (e não contar a ninguém).'}</p>
      <How>
        {s.parts.map((p) => <p key={p.k} className="s">{p.label}: {p.pts} de {p.max}{p.known ? '' : ' (por indicar)'}</p>)}
        <p className="s">Quatro coisas, de 0 a 100. Emergência: o fundo face a 12 meses de despesa. Imprevistos: face a {money(w.cushionTarget)}. Poupança: cheia aos 20% do que entra. Meses livres: o primeiro conta mais, porque é o que custa.</p>
        <p className="s">Níveis: Frágil até 39 · A construir 40 · Sólida 70 · Folgada 90.</p>
      </How>
    </section>
  );
}

// ───────────────────────── A carteira ─────────────────────────

const KIND_COLOR: Record<PosKind, string> = { etf: '#FFB27A', acoes: '#FF7A1F', cripto: '#E2532F', fundos: '#F6D2B4', obrigacoes: '#9FB3C8', ppr: '#D7A6F0', garantido: '#7DD3A0', salvados: '#8FB4E8', outro: '#C9B8A8' };

/**
 * A carteira de quem vê: as posições de hoje das contas à vista (na vista «Eu», só a parte de cada um), juntas por
 * ativo, e as contas de investimento ainda sem detalhe. O valor de cada conta manda; o que sobra das posições é
 * dinheiro por investir nessa plataforma.
 */
function usePortfolio(w: W) {
  const { holdings, holdingSnaps } = useHouse();
  return useMemo(() => {
    const acc = new Map(w.shown.map((a) => [a.id, a]));
    const raw = currentPositions(holdings.rows, holdingSnaps.rows).filter((p) => acc.has(p.asset_id));
    const part = (id: string) => (w.casa ? 1 : acc.get(id)!.part);
    const accVal = (id: string) => { const a = acc.get(id)!; return (w.casa ? a.value : a.mine) / U; };
    // Certificados, depósitos, PPR e salvados entram inteiros, como um ativo só (o nome da conta).
    // Uma conta de cripto sem posições (ex.: cripto em staking) também entra inteira, como cripto.
    const rawAcc = new Set(raw.map((p) => p.asset_id));
    const wk = (a: { kind: string; id: string }) => wholeKind(a.kind, a.id) ?? (a.kind === 'cripto' && !rawAcc.has(a.id) ? 'cripto' : null);
    const whole: Position[] = [...acc.values()].filter((a) => wk(a) && accVal(a.id) > 0).map((a) => ({
      holding: { id: `acc:${a.id}`, asset_id: a.id, key: `acc:${a.id}`, name: a.name, isin: null, ticker: null, kind: wk(a)! },
      asset_id: a.id, on: todayStr(), value: accVal(a.id), cost: null,
    }));
    const ps: Position[] = [...raw.map((p) => ({ ...p, value: p.value * part(p.asset_id), cost: p.cost === null ? null : p.cost * part(p.asset_id) })), ...whole];
    const withPos = new Set(ps.map((p) => p.asset_id));
    const platforms = [...withPos].map((id) => {
      const items = ps.filter((p) => p.asset_id === id).sort((a, b) => b.value - a.value);
      const sum = items.reduce((t, p) => t + p.value, 0), value = Math.max(accVal(id), sum);
      return { id, name: acc.get(id)!.name, value, items, cash: value - sum > 1 ? value - sum : 0, perf: perf(items) };
    }).sort((a, b) => b.value - a.value);
    const undetailed = [...acc.values()].filter((a) => a.id !== 'salvados' && familyOfKind(a.kind) === 'investimentos' && !withPos.has(a.id) && accVal(a.id) > 0).map((a) => ({ id: a.id, name: a.name, value: accVal(a.id), kind: a.kind }));
    const cash = platforms.reduce((t, p) => t + p.cash, 0), und = undetailed.reduce((t, a) => t + a.value, 0);
    const p = perf(ps), groups = groupBySecurity(ps);
    // Por tipo: ETF, ações, cripto… cada um com os seus ativos, do maior para o menor.
    const types = byKind(ps).map((k) => { const gs = groups.filter((g) => g.kind === k.kind); return { kind: k.kind, groups: gs, perf: perf(gs.flatMap((g) => g.items)) }; });
    return { ps, groups, types, platforms, undetailed, kinds: byKind(ps), cash, und, perf: p, total: p.value + cash + und };
  }, [w.shown, w.casa, holdings.rows, holdingSnaps.rows]);
}
type Pf = ReturnType<typeof usePortfolio>;

const GainTxt = ({ g, pc }: { g: number | null; pc?: number | null }) => g === null ? null : <span className={`gain ${g >= 0 ? 'up' : 'down'}`}>{signed(g)}{pc != null ? ` (${pct1(pc)})` : ''}</span>;

function PortfolioHead({ pf }: { pf: Pf }) {
  const segs = [...pf.kinds.map((k) => ({ k: POS_KIND[k.kind], v: k.value, c: KIND_COLOR[k.kind] })), { k: 'Por investir', v: pf.cash, c: 'var(--line)' }, { k: 'Por detalhar', v: pf.und, c: 'var(--sub)' }].filter((x) => x.v > 0.5);
  const sum = segs.reduce((t, x) => t + x.v, 0) || 1;
  return (
    <section className="tile pane networth" aria-label="A carteira">
      <span className="s">A carteira de investimento</span>
      <p className="xl"><Odometer inline value={eur(Math.round(pf.total * 100) * 1000, 0)} /><small>€</small></p>
      {pf.perf.gain !== null
        ? <p className="nw-ch"><GainTxt g={pf.perf.gain} pc={pf.perf.pct} /> <span className="s">desde a compra{pf.perf.covered < 0.97 ? `, em ${Math.round(pf.perf.covered * (pf.perf.value / (pf.total || 1)) * 100)}% da carteira (onde se sabe o custo)` : ''}</span></p>
        : <p className="s">{pf.ps.length ? 'O ganho aparece quando os prints mostrarem o valor investido.' : 'Junta prints das corretoras e a NIKKI mostra o que está dentro de cada conta.'}</p>}
      <div className="nw-bar" role="img" aria-label={segs.map((x) => `${x.k} ${eu(x.v)}`).join(', ')}>{segs.map((x) => <i key={x.k} style={{ flexGrow: x.v / sum, background: x.c }} />)}</div>
      <ul className="nw-key">{segs.map((x) => <li key={x.k}><i style={{ background: x.c }} /><span>{x.k}</span><b>{eu(x.v)} · {Math.round((x.v / sum) * 100)}%</b></li>)}</ul>
    </section>
  );
}

/** Por ativo: o mesmo ETF ou ação de todas as plataformas numa linha, que se abre para ver plataforma a plataforma. */
function ByAsset({ pf }: { pf: Pf }) {
  const name = (id: string) => pf.platforms.find((p) => p.id === id)?.name ?? '';
  const pc = (v: number) => `${Math.round((v / (pf.total || 1)) * 100)}%`;
  return (
    <div className="stack">{pf.types.map((t) => (
      <section key={t.kind} className="tile card rows pf-list" aria-label={POS_KIND[t.kind]}>
        <div className="pf-type"><span className="pf-type-n"><i style={{ background: KIND_COLOR[t.kind] }} />{POS_KIND[t.kind]}</span><span className="v">{eu(t.perf.value)} · {pc(t.perf.value)}<GainTxt g={t.perf.gain} pc={t.perf.pct} /></span></div>
        {t.groups.map((g: Group) => (
          <details key={g.key} className="pf-g">
            <summary>
              <span className="st2"><span>{g.name}</span><span className="s">{[g.ticker, g.items.length > 1 ? `${g.items.length} plataformas` : g.items[0].holding.id.startsWith('acc:') ? '' : name(g.items[0].asset_id), pc(g.perf.value)].filter(Boolean).join(' · ')}</span></span>
              <span className="v">{eu(g.perf.value)}<GainTxt g={g.perf.gain} pc={g.perf.pct} /></span>
            </summary>
            <ul>{g.items.map((it) => <li key={it.holding.id}><span>{name(it.asset_id)}</span><span className="v">{eu(it.value)}<GainTxt g={it.cost === null ? null : it.value - it.cost} /></span></li>)}</ul>
          </details>
        ))}
      </section>
    ))}</div>
  );
}

/** Por plataforma: cada conta com o que tem dentro e o dinheiro por investir. */
function ByPlatform({ pf }: { pf: Pf }) {
  return (
    <section className="tile card rows pf-list" aria-label="Por plataforma">
      {pf.platforms.map((p) => (
        <details key={p.id} className="pf-g">
          <summary>
            <span className="st2"><span>{p.name}</span><span className="s">{p.items.length} {p.items.length === 1 ? 'posição' : 'posições'}{p.cash ? ` · ${eu(p.cash)} por investir` : ''}</span></span>
            <span className="v">{eu(p.value)}<GainTxt g={p.perf.gain} pc={p.perf.pct} /></span>
          </summary>
          <ul>{p.items.map((it) => <li key={it.holding.id}><span>{it.holding.name}</span><span className="v">{eu(it.value)}<GainTxt g={it.cost === null ? null : it.value - it.cost} /></span></li>)}</ul>
        </details>
      ))}
    </section>
  );
}

const TIPO: Record<string, { ic: string; label: string }> = { bom: { ic: '✓', label: 'Está bem' }, atencao: { ic: '!', label: 'Atenção' }, ideia: { ic: '→', label: 'Ideia' } };

/**
 * A análise da carteira pelo Claude, sempre marcada como feita por IA e sem pretensão de aconselhamento. Só entra a
 * carteira de quem pede (as suas contas e a parte dos dois); só quem pediu a vê.
 */
function AiReview({ hasData }: { hasData: boolean }) {
  const { house, partner, appAdmin } = useSession();
  const { reviews } = useHouse();
  const { toast } = useOverlays();
  const [busy, setBusy] = useState(false);
  const r = reviews.rows[0];
  // Uma análise pedida por semana (quem administra a app não tem limite); a mensal chega sozinha.
  const nextOn = !appAdmin && r ? new Date(new Date(r.created_at).getTime() + 7 * 86_400_000) : null;
  const wait = !!nextOn && nextOn.getTime() > Date.now();
  async function run() {
    if (!house || busy || wait) return;
    setBusy(true);
    const { data, error } = await supabase.functions.invoke('portfolio-review', { body: { casa: house.id, trigger: 'pedido' } });
    setBusy(false);
    if (error || !data?.review) { toast(data?.error ?? 'A análise não ficou pronta. Tenta outra vez daqui a pouco.'); return; }
    reviews.reload();
  }
  const when = r ? new Date(r.created_at) : null;
  return (
    <section className="tile pane ai-review" aria-label="Análise da carteira feita por IA">
      <div className="ai-top"><span className="ai-badge"><span aria-hidden="true">✦</span> Feito por IA · Claude</span>{when && <span className="s">{shortDate(r!.created_at)}{r!.trigger === 'mensal' ? ' · a do mês' : ''}</span>}</div>
      <p className="ai-disc">Não é aconselhamento financeiro nem de investimento, e a NIKKI não é consultora. São observações automáticas, que podem estar erradas, para pensar com calma. Antes de decidir, confirma com quem é do ofício.</p>
      {r ? <>
        <p className="l ai-sum">{r.review.resumo}</p>
        <ul className="ai-pts">{r.review.pontos.map((p, j) => <li key={j} className={`t-${p.tipo}`}><i aria-hidden="true">{TIPO[p.tipo]?.ic ?? '→'}</i><span><b>{p.titulo}</b><span className="sr"> ({TIPO[p.tipo]?.label})</span><span className="s">{p.texto}</span></span></li>)}</ul>
        {r.review.perguntas.length > 0 && <div className="ai-q"><span className="s">Para pensar</span>{r.review.perguntas.map((q, j) => <p key={j}>{q}</p>)}</div>}
        <p className="s">Com base em {eu(r.basis.total)} de carteira, a {shortDate(`${r.basis.on}T12:00:00`)}.</p>
      </> : <p className="s" style={{ fontSize: 'var(--t-m)' }}>{hasData ? 'Ainda sem análise. Uma por mês chega sozinha depois de atualizares os valores; ou pede já.' : 'Primeiro, a carteira: junta prints das corretoras em «Atualizar valores».'}</p>}
      <button type="button" className="btn quiet wide press" disabled={busy || !hasData || wait} onClick={run}>{busy ? <span className="shimmer">O Claude está a olhar para a carteira…</span> : wait ? `Próxima análise a ${nextOn!.toLocaleDateString('pt-PT', { day: 'numeric', month: 'long' })}` : r ? 'Nova análise' : 'Analisar a minha carteira'}</button>
      <p className="s">{appAdmin ? 'Sem limite de análises (administração).' : 'Uma análise pedida por semana; a do mês chega sozinha, e um pedido perto dela conta como a do mês.'} Entra só a tua carteira{partner ? ` (e a parte do que é dos dois); a de ${partner.name} fica de fora` : ''}. Só tu vês esta análise.</p>
    </section>
  );
}

/** A carteira: o total e o ganho, o peso de cada tipo, por ativo ou por plataforma, e a análise feita por IA. */
function Portfolio({ w }: { w: W }) {
  const pf = usePortfolio(w);
  const [by, setBy] = useState<'ativo' | 'plataforma'>(() => (store.get('nikki_pf_by') === 'plataforma' ? 'plataforma' : 'ativo'));
  const pick = (v: 'ativo' | 'plataforma') => { setBy(v); store.set('nikki_pf_by', v); };
  return (
    <>
      <PortfolioHead pf={pf} />
      {pf.ps.length > 0 && <>
        <div className="seg" role="group" aria-label="Ver"><button className="press" aria-pressed={by === 'ativo'} onClick={() => pick('ativo')}>Por ativo</button><button className="press" aria-pressed={by === 'plataforma'} onClick={() => pick('plataforma')}>Por plataforma</button></div>
        {by === 'ativo' ? <ByAsset pf={pf} /> : <ByPlatform pf={pf} />}
      </>}
      {pf.undetailed.length > 0 && <section className="tile card rows" aria-label="Por detalhar">
        <div><span className="s">Por detalhar</span><span className="s">{eu(pf.und)}</span></div>
        {pf.undetailed.map((a) => <Link key={a.id} className="press" to="/patrimonio/atualizar"><span className="st2"><span>{a.name}</span><span className="s">Um print desta conta mostra o que tem dentro</span></span><span className="v">{eu(a.value)}</span></Link>)}
      </section>}
      <AiReview hasData={pf.total > 0} />
    </>
  );
}

/** Próximos passos: o que falta, com os pontos que vale. Missões, não sermões. */
function Steps({ w }: { w: W }) {
  const { open, toast } = useOverlays();
  const { house, me } = useSession();
  const { goals } = useHouse();
  const pts = (k: string) => { const p = w.score.parts.find((x) => x.k === k)!; return p.max - p.pts; };
  const items: { t: string; d: string; p: number; go?: () => void }[] = [];
  if (!w.incomeRows.length) items.push({ t: 'Dizer quanto entra', d: 'Salário, subsídio de alimentação, extras. Com isto, a NIKKI faz o plano do mês por ti.', p: pts('savings'), go: () => open(<IncomeSheet />) });
  if (!w.spend) items.push({ t: 'Fechar o primeiro mês de despesas', d: 'Um mês completo e a NIKKI já sabe quanto custa a vossa vida. O resto vem daí.', p: 0 });
  for (const role of ['emergency', 'cushion'] as FundRole[]) {
    const f = role === 'emergency' ? w.emergency : w.cushion;
    if (!f.list.length && !f.spill.length) items.push({ t: role === 'emergency' ? 'Dizer onde está o fundo de emergência' : 'Dizer onde está o fundo para imprevistos', d: `Ainda não existe? Começa-se ${WHERE[role]}. Até 10 € contam.`, p: pts(role), go: () => open(<ChooseFund role={role} />) });
    for (const a of f.list) if (!a.check.ok) items.push({ t: `«${a.name}» não conta como ${ROLE[role].toLowerCase()}`, d: `${KINDS[a.kind as AssetKind]?.name ?? 'Este tipo'} ${a.check.why}. Melhor ${WHERE[role]}.`, p: 0, go: () => open(<AssetSheet asset={a} />) });
  }
  if (w.emergencyTarget && w.emergency.list.length && w.emergency.value < w.emergencyTarget) items.push({ t: `Faltam ${money(w.emergencyTarget - w.emergency.value)} no fundo de emergência`, d: w.plan?.emergency ? `Com ${money(w.plan.emergency)} por mês, fica completo ${((m) => (m === 1 ? 'no próximo mês' : `daqui a ${m} meses`))(Math.ceil((w.emergencyTarget - w.emergency.value) / w.plan.emergency))}.` : 'O plano do mês diz quanto pôr.', p: pts('emergency') });
  if ((w.cushion.list.length || w.cushion.spill.length) && w.cushion.value < w.cushionTarget) items.push({ t: `Faltam ${money(w.cushionTarget - w.cushion.value)} no fundo para imprevistos`, d: 'Para a máquina de lavar que avaria sempre ao domingo.', p: pts('cushion') });
  if (w.sv && w.sv.rate !== null && w.sv.rate < 0.2) items.push({ t: 'Poupar 20% do que entra', d: `Hoje fica ${Math.round(w.sv.rate * 100)}%. Faltam ${money(Math.max(0, 0.2 * w.income - w.sv.surplus))} por mês.`, p: pts('savings') });
  const has = w.goal && goals.rows.some((g) => g.metric === w.goal!.metric && g.status === 'active' && (g.owner_id === null) === w.casa);
  async function makeGoal() {
    const g = w.goal!;
    const { error } = await supabase.from('goals').insert({ household_id: house!.id, owner_id: w.casa ? null : me!.id, title: g.title, metric: g.metric, target: g.metric.startsWith('fund:') ? (g.target / U).toFixed(2) : g.target, due_on: g.due, created_by: me!.id });
    if (error) toast('Não deu para criar o objetivo. Tenta outra vez.'); else toast('Objetivo criado. A NIKKI vai torcer por vocês.', { ok: true });
  }
  if (!items.length && !w.goal) return null;
  return (
    <section className="tile card rows steps2" aria-label="Próximos passos">
      <div><span className="s">Próximos passos</span></div>
      {items.slice(0, 5).map((it) => {
        const body = <><span className="st2"><span>{it.t}</span><span className="s">{it.d}</span></span>{it.p > 0 && <span className="pts">+{it.p}</span>}</>;
        return it.go ? <button key={it.t} className="press" onClick={it.go}>{body}</button> : <div key={it.t}>{body}</div>;
      })}
      {w.goal && !has && <button className="press" onClick={makeGoal}><span className="st2"><span>Criar objetivo: {w.goal.title}</span><span className="s">até {shortDate(w.goal.due)}{w.casa ? ', para a casa' : ', só teu'}. Fica nos Objetivos.</span></span><Icon n="plus" s={18} /></button>}
    </section>
  );
}

/**
 * Meses livres: quantos meses por ano o rendimento passivo de um ano inteiro paga, contados como férias a partir
 * de 1 de janeiro ("podiam estar de férias de janeiro a maio").
 */
function Free({ w }: { w: W }) {
  if (!w.spend) return (
    <section className="tile pane" aria-label="Meses livres" style={{ minHeight: 0 }}>
      <span className="s">Meses do ano que os investimentos pagam</span>
      <p className="s" style={{ fontSize: 'var(--t-m)' }}>Aparece ao primeiro mês completo de despesas.</p>
    </section>
  );
  const today = todayStr(), v = vacationUntil(w.fm, Number(today.slice(0, 4)));
  const they = w.casa ? 'Podiam' : 'Podias';
  const mon = (d: string) => monthName(d.slice(0, 7));
  const head = v.whole ? `${they} estar de férias o ano inteiro.`
    : !v.until ? 'Ainda não chega para um dia de férias. Mas já é dinheiro a trabalhar.'
      : v.monthEnd ? (v.until.slice(5, 7) === '01' ? `${they} estar de férias o mês de janeiro inteiro.` : `${they} estar de férias de janeiro a ${mon(v.until)}.`)
        : `${they} estar de férias de 1 de janeiro a ${Number(v.until.slice(8, 10))} de ${mon(v.until)}.`;
  return (
    <section className="tile pane free" aria-label="Meses livres" style={{ minHeight: 0 }}>
      <span className="s">Com o que os investimentos rendem num ano</span>
      <p className="l">{head}</p>
      <Year free={w.fm} label={`${fm1(w.fm)} de 12 meses pagos pelos investimentos`} />
      <p className="free-key" aria-hidden="true"><span><i />de férias</span><span><i />a trabalhar</span></p>
      <p className="s"><span className="big2">{fm1(w.fm)}</span> meses livres por ano · {money(w.passiveYear)} por ano acima da inflação</p>
      <How>
        <p className="s">Os investimentos rendem {money(w.passiveYear)} por ano, já sem a inflação (o retorno que indicaram, menos 2%). A casa e os carros não entram: não pagam o supermercado.</p>
        <p className="s">{money(w.passiveYear)} ÷ {money(w.spend.avg)} de despesa média por mês = {fm1(w.fm)} meses. Contados a partir de 1 de janeiro, são as férias que o rendimento de um ano paga.</p>
      </How>
    </section>
  );
}

/** Filhos da casa: a meta do fundo para imprevistos é 2 000 € por adulto + 500 € por cada filho. */
function Kids() {
  const { house, reload } = useSession();
  const { toast } = useOverlays();
  const [n, setN] = useState(house?.children ?? 0);
  useEffect(() => setN(house?.children ?? 0), [house?.children]);
  if (!house) return null;
  const set = async (v: number) => {
    const was = n; setN(v);
    const { error } = await supabase.from('households').update({ children: v }).eq('id', house.id);
    if (error) { setN(was); toast('Não deu para guardar. Tenta outra vez.'); } else reload();
  };
  return (
    <div className="kids">
      <span className="s">2 000 € por adulto + 500 € por filho</span>
      <span className="kids-n">
        <button type="button" className="tb press" aria-label="Menos um filho" disabled={n <= 0} onClick={() => set(n - 1)}>−</button>
        <span aria-live="polite">{n === 0 ? 'Sem filhos' : n === 1 ? '1 filho' : `${n} filhos`}</span>
        <button type="button" className="tb press" aria-label="Mais um filho" disabled={n >= 20} onClick={() => set(n + 1)}>+</button>
      </span>
    </div>
  );
}

function FundCard({ w, role }: { w: W; role: FundRole }) {
  const { open } = useOverlays();
  const owner = useOwner();
  const f = role === 'emergency' ? w.emergency : w.cushion;
  const target = role === 'emergency' ? w.emergencyTarget : w.cushionTarget;
  const pct = target ? Math.min(1, f.value / target) : 0;
  return (
    <section className="tile fund" aria-label={ROLE[role]}>
      <div className="pane-top"><span className="s">{ROLE[role]}</span>{target ? <span className="s">{Math.round(pct * 100)}%</span> : null}</div>
      <p className="l">{money(f.value)}{target ? <span className="s"> de {money(target)}</span> : null}</p>
      {target ? <div className="gbar" aria-hidden="true"><i className={pct >= 1 ? 'ok' : ''} style={{ width: `${pct * 100}%` }} /></div> : null}
      <p className="s">{role === 'emergency'
        ? (w.spend ? `12 meses × ${money(w.spend.avg)} de despesa média.` : 'A meta são 12 meses de despesa. A NIKKI faz a conta ao primeiro mês completo.')
        : `Pelo menos ${money(w.cushionTarget)}, à mão no próprio dia. Para o que avaria sem avisar.`}</p>
      {role === 'cushion' && <Kids />}
      {f.overflow > 0 && <p className="s why"><span className="dot" aria-hidden="true" /><span>{role === 'emergency' ? `O fundo de emergência está completo. Os ${money(f.overflow)} a mais passam para o ${ROLE.cushion.toLowerCase()}.` : `Inclui ${money(f.overflow)} a mais do fundo de emergência.`}</span></p>}
      {f.list.map((a) => (
        <button key={a.id} type="button" className="fund-acc press" onClick={() => open(<AssetSheet asset={a} />)}>
          <span><span>{a.name}</span><span className="s">{KINDS[a.kind as AssetKind]?.name} · {owner(a.owner_id)}</span></span>
          <span className={a.check.ok ? 'v' : 'v warn'}>{a.check.ok ? money(a.mine) : 'não conta'}</span>
        </button>
      ))}
      {f.spill.map((a) => (
        <button key={a.id} type="button" className="fund-acc press" onClick={() => open(<AssetSheet asset={a} />)}>
          <span><span>{a.name}</span><span className="s">Excedente do fundo de emergência · {owner(a.owner_id)}</span></span>
          <span className="v">{money(f.overflow)}</span>
        </button>
      ))}
      {!f.list.length && !f.spill.length && <button className="btn quiet press" style={{ alignSelf: 'flex-start' }} onClick={() => open(<ChooseFund role={role} />)}>Onde está? <Icon n="arrow" s={18} /></button>}
      <p className="s">Onde guardar: {WHERE[role]}.</p>
    </section>
  );
}

function Funds({ w }: { w: W }) {
  return <div className="stack"><FundCard w={w} role="emergency" /><FundCard w={w} role="cushion" /></div>;
}

/**
 * Quanto temos: o total (do casal, ou teu com a tua parte do que é dos dois), quanto mudou num mês e onde está, numa
 * barra só: emergência, imprevistos, investimentos e bens. Se há valores velhos, diz quantos e leva a atualizar.
 */
function NetWorth({ w, stale }: { w: W; stale: number }) {
  const { partner } = useSession();
  const nav = useNavigate();
  const n = w.net;
  if (!w.mine.length) return (
    <section className="tile pane networth" aria-label="Quanto temos">
      <span className="s">Quanto temos</span>
      <p className="l">Ainda nada por aqui.</p>
      <p className="s">Junta as contas e os investimentos, ou cola prints do banco e a NIKKI lê-os.</p>
      <Link className="btn wide press" to="/patrimonio/atualizar">Começar <Icon n="arrow" s={20} /></Link>
    </section>
  );
  const ch = changeSince(w.history);
  const em = w.emergency.value, cu = w.cushion.value;
  const inv = Math.max(0, n.invested - em - cu), bens = Math.max(0, n.total - n.invested);
  const segs = [
    { k: 'Emergência', v: em, c: LV.emergency }, { k: 'Imprevistos', v: cu, c: LV.cushion },
    { k: 'Investimentos', v: inv, c: LV.invest }, { k: 'Bens', v: bens, c: 'var(--sub)' },
  ].filter((x) => x.v > 0);
  const sum = segs.reduce((t, x) => t + x.v, 0) || 1;
  return (
    <section className="tile pane networth" aria-label="Quanto temos">
      <span className="s">{w.casa ? (partner ? 'Quanto temos, os dois' : 'Quanto tenho') : 'Quanto tens'}{!w.casa && partner && n.shared ? ` · com a tua parte do que é dos dois` : ''}</span>
      <p className="xl"><Odometer inline value={eur(n.total, 0)} /><small>€</small></p>
      {ch && <p className={`nw-ch ${ch.delta >= 0 ? 'up' : 'down'}`}>{ch.delta >= 0 ? '↗︎' : '↘︎'} {ch.delta >= 0 ? '+' : '−'}{money(Math.abs(ch.delta))} <span className="s">desde {day(ch.since)}</span></p>}
      <div className="nw-bar" role="img" aria-label={segs.map((x) => `${x.k} ${money(x.v)}`).join(', ')}>{segs.map((x) => <i key={x.k} style={{ flexGrow: x.v / sum, background: x.c }} />)}</div>
      <ul className="nw-key">{segs.map((x) => <li key={x.k}><i style={{ background: x.c }} /><span>{x.k}</span><b>{money(x.v)}</b></li>)}</ul>
      {stale > 0 && <button type="button" className="nw-stale press" onClick={() => nav('/patrimonio/atualizar')}><span className="dot" aria-hidden="true" /><span>{stale === 1 ? '1 conta tem' : `${stale} contas têm`} o valor de há mais de um mês. O total pode estar desatualizado.</span><b>Atualizar</b></button>}
    </section>
  );
}

// Um dia «AAAA-MM-DD» (hora local) em texto curto.
const day = (d: string) => shortDate(`${d}T12:00:00`);

/** As contas por família (contas, poupança garantida, investimentos, bens), cada uma com a idade do valor. */
function Assets({ w }: { w: W }) {
  const nav = useNavigate();
  const { open } = useOverlays();
  const owner = useOwner();
  const last = useLastOn();
  const today = todayStr();
  if (!w.shown.length) return <p className="s">{w.casa || !w.items.length ? 'Ainda nada por aqui. Junta as contas, os depósitos e os investimentos. A casa própria também, só para a fotografia.' : 'Ainda nada teu. Junta as tuas contas, depósitos e investimentos.'}</p>;
  const groups = FAMILY_ORDER.map((f) => [f, w.shown.filter((a) => familyOfKind(a.kind) === f)] as const).filter(([, l]) => l.length);
  return (
    <div className="stack">{groups.map(([f, l]) => (
      <section key={f} className="tile card rows" aria-label={FAMILY_NAME[f]}>
        <div><span className="s">{FAMILY_NAME[f]}</span><span className="s">{money(l.reduce((t, a) => t + (w.casa ? a.value : a.mine), 0))}</span></div>
        {l.map((a) => {
          const on = a.id === 'salvados' ? today : last.get(a.id) ?? null, old = a.id !== 'salvados' && isStale(on, today);
          return (
            <button key={a.id} className="press" onClick={() => (a.id === 'salvados' ? nav('/salvados') : open(<AssetSheet asset={a} />))} style={a.part === 0 ? { opacity: 0.5 } : undefined}>
              <span className="st2"><span>{a.name}</span><span className="s">{[KINDS[a.kind as AssetKind]?.name ?? a.kind, owner(a.owner_id), a.liq !== 'out' && yields(a.kind) ? `${String(a.expected_return).replace('.', ',')}%/ano` : '', a.role ? ROLE[a.role === 'both' ? 'emergency' : a.role].toLowerCase() : ''].filter(Boolean).join(' · ')}</span></span>
              <span className="v">{w.casa ? money(a.value) : money(a.mine)}{!w.casa && a.part < 1 ? <span className="s"> de {money(a.value)}</span> : null}<span className={`s age${old ? ' warn' : ''}`}>{ageLabel(on, today)}</span></span>
            </button>
          );
        })}
      </section>
    ))}</div>
  );
}

type ReadLine = { label: string; value: number; rate: number | null; kind: string; match: string | null; positions?: ReadPosition[] };
type NewAcc = { key: string; on: boolean; name: string; value: string; kind: AssetKind; rate: number | null; shared: boolean; positions: ReadPosition[] };

/**
 * Reduz uma imagem (no máximo 1600 px de altura ou largura) e devolve-a em base64, para os prints irem leves. Uma de
 * cada vez e a libertar a memória logo a seguir: no iPhone, muitas imagens grandes ao mesmo tempo esgotam a memória.
 */
async function shrink(f: File): Promise<{ media_type: string; data: string }> {
  let src: ImageBitmap | HTMLImageElement, w: number, h: number, url = '';
  try {
    const bmp = await createImageBitmap(f);
    src = bmp; w = bmp.width; h = bmp.height;
  } catch {
    // Sem createImageBitmap (ou se falhar com este formato): pela imagem normal.
    url = URL.createObjectURL(f);
    const img = new Image();
    await new Promise<void>((ok, ko) => { img.onload = () => ok(); img.onerror = () => ko(new Error('imagem')); img.src = url; });
    src = img; w = img.naturalWidth; h = img.naturalHeight;
  }
  const k = Math.min(1, 1600 / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
  const out = c.toDataURL('image/jpeg', 0.8);
  if ('close' in src) src.close();
  if (url) URL.revokeObjectURL(url);
  c.width = 0; c.height = 0;
  if (!out.startsWith('data:image/jpeg')) throw new Error('imagem');
  return { media_type: 'image/jpeg', data: out.slice(out.indexOf(',') + 1) };
}

/** «Quanto rende por ano?»: escolhe-se num toque. «Não sei» usa o habitual para esse tipo. */
function RateAsk({ kind, value, onPick, note }: { kind: string; value: number | null | undefined; onPick: (v: number) => void; note?: string }) {
  return (
    <div className="rate-ask">
      <span className="s">{note ?? 'Quanto rende por ano?'}</span>
      <div className="chips" role="group" aria-label="Rendimento por ano">
        {(value != null && !RATE_CHOICES.includes(value) ? [...RATE_CHOICES, value].sort((a, b) => a - b) : RATE_CHOICES).map((r) => <button key={r} type="button" className="press" aria-pressed={value === r} onClick={() => onPick(r)}>{String(r).replace('.', ',')}%</button>)}
        <button type="button" className="press" aria-pressed={false} onClick={() => onPick(RETURN[kind as AssetKind] ?? 0)}>Não sei</button>
      </div>
    </div>
  );
}

/** As posições lidas de um print, para conferir antes de guardar. */
function PosList({ ps }: { ps: ReadPosition[] }) {
  const p = perf(ps);
  return (
    <details className="inv-pos">
      <summary className="s">{ps.length} {ps.length === 1 ? 'posição' : 'posições'} lá dentro · {eu(p.value)}{p.gain !== null ? ` · ${signed(p.gain)}` : ''}</summary>
      <ul>{ps.map((x, j) => <li key={j}><span>{x.name}{x.ticker ? <span className="s"> {x.ticker}</span> : null}</span><span className="v">{eu(x.value)}{x.cost !== null ? <span className={`s ${x.value >= x.cost ? 'up' : 'down'}`}> {signed(x.value - x.cost)}</span> : null}</span></li>)}</ul>
    </details>
  );
}

/**
 * Atualizar valores: todas as contas de quem vê (as suas e as dos dois) numa lista, para escrever número a número, ou
 * colar prints do banco que o Claude lê. Na dúvida sobre quanto rende uma conta, pergunta. Nada se guarda sem «Guardar».
 */
function Inventory() {
  const { me, partner, house } = useSession();
  const { assets, snapshots, holdings, holdingSnaps, reviews } = useHouse();
  const { toast } = useOverlays();
  const nav = useNavigate();
  const last = useLastOn();
  const today = todayStr();
  const mine = useMyAccounts();
  const latest = useMemo(() => {
    const m = new Map<string, { on: string; v: number }>();
    for (const x of snapshots.rows) { const c = m.get(x.asset_id); if (!c || x.on_date >= c.on) m.set(x.asset_id, { on: x.on_date, v: toU(x.value) }); }
    return m;
  }, [snapshots.rows]);
  // As que precisam de atenção primeiro (valor velho ou rendimento por confirmar); depois por família e nome.
  const list = [...mine].sort((a, b) => {
    const pa = isStale(last.get(a.id) ?? null, today) || needsRate(a) ? 0 : 1, pb = isStale(last.get(b.id) ?? null, today) || needsRate(b) ? 0 : 1;
    return pa - pb || FAMILY_ORDER.indexOf(familyOfKind(a.kind)) - FAMILY_ORDER.indexOf(familyOfKind(b.kind)) || a.name.localeCompare(b.name, 'pt');
  });
  const theirs = partner ? assets.rows.filter((a) => !a.archived && a.owner_id === partner.id) : [];
  const [vals, setVals] = useState<Record<string, string>>({});
  const [rates, setRates] = useState<Record<string, number>>({});
  const [read, setRead] = useState<Record<string, { rate: number | null }>>({});
  const [pos, setPos] = useState<Record<string, ReadPosition[]>>({});
  const [news, setNews] = useState<NewAcc[]>([]);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [said, setSaid] = useState('');
  const file = useRef<HTMLInputElement>(null);

  // Os prints vão em grupos de 10 (pedidos leves, que o iPhone aguenta), preparados um a um; as linhas com o mesmo nome
  // de grupos diferentes juntam-se (as posições somam-se pela chave do ativo).
  async function readPrints(files: File[]) {
    const imgs = files.filter((f) => f.type.startsWith('image/')).slice(0, 60);
    if (!imgs.length || !house) return;
    const groups: File[][] = [];
    for (let i = 0; i < imgs.length; i += 10) groups.push(imgs.slice(i, i + 10));
    setBusy(true);
    const lines: ReadLine[] = [];
    let fail = '', skipped = 0;
    try {
      for (let g = 0; g < groups.length; g++) {
        setSaid(imgs.length === 1 ? 'A ler o print…' : groups.length > 1 ? `A ler ${imgs.length} prints (parte ${g + 1} de ${groups.length})…` : `A ler ${imgs.length} prints…`);
        const images: { media_type: string; data: string }[] = [];
        for (const f of groups[g]) { try { images.push(await shrink(f)); } catch { skipped++; } }
        if (!images.length) continue;
        const { data, error } = await supabase.functions.invoke('wealth-read', { body: { casa: house.id, images } });
        const got = (data?.lines ?? []) as ReadLine[];
        if (error || !got.length) { fail = data?.error ?? 'Não deu para ler uma parte dos prints.'; continue; }
        for (const l of got) {
          const same = lines.find((x) => (x.match && x.match === l.match) || (!x.match && !l.match && norm(x.label) === norm(l.label)));
          if (!same) { lines.push({ ...l, positions: l.positions ?? [] }); continue; }
          // A mesma conta em dois grupos: fica o valor maior e as posições de ambos (sem repetir o mesmo ativo).
          same.value = Math.max(same.value, l.value);
          same.rate = same.rate ?? l.rate;
          const keys = new Set((same.positions ?? []).map(secKey));
          same.positions = [...(same.positions ?? []), ...(l.positions ?? []).filter((p) => !keys.has(secKey(p)))];
        }
      }
      if (!lines.length) { setSaid(fail || (skipped ? `Não consegui abrir ${skipped === imgs.length ? 'os prints' : `${skipped} dos prints`}. Tenta com menos de cada vez.` : 'Não deu para ler. Escreve os valores à mão.')); return; }
      const v: Record<string, string> = {}, r: Record<string, { rate: number | null }> = {}, ps: Record<string, ReadPosition[]> = {}, add: NewAcc[] = [];
      for (const l of lines) {
        const id = matchAccount(l, mine);
        if (id) { v[id] = eur(toU(l.value.toFixed(2))).replace(/\s/g, ''); r[id] = { rate: l.rate }; if (l.positions?.length) ps[id] = l.positions; }
        else add.push({ key: `${l.label}:${add.length}`, on: true, name: l.label, value: eur(toU(l.value.toFixed(2))).replace(/\s/g, ''), kind: (l.kind in KINDS ? l.kind : 'outro') as AssetKind, rate: l.rate, shared: false, positions: l.positions ?? [] });
      }
      setVals((x) => ({ ...x, ...v })); setRead((x) => ({ ...x, ...r })); setPos((x) => ({ ...x, ...ps }));
      setNews((x) => [...x, ...add.filter((n) => !x.some((y) => norm(y.name) === norm(n.name)))]);
      // A taxa que o print mostra entra como resposta (pode mudar-se).
      setRates((x) => ({ ...x, ...Object.fromEntries(Object.entries(r).filter(([, y]) => y.rate !== null).map(([k, y]) => [k, y.rate!])) }));
      const n = Object.keys(v).length, np = lines.reduce((t, l) => t + (l.positions?.length ?? 0), 0);
      setSaid(`Li ${imgs.length} ${imgs.length === 1 ? 'print' : 'prints'}: ${n ? `${n} ${n === 1 ? 'valor' : 'valores'}` : ''}${n && add.length ? ' e ' : ''}${add.length ? `${add.length} ${add.length === 1 ? 'conta nova' : 'contas novas'}` : ''}${np ? `, com ${np} ${np === 1 ? 'posição' : 'posições'} lá dentro` : ''}. Confere e guarda.${skipped ? ` (${skipped} ${skipped === 1 ? 'print não abriu' : 'prints não abriram'}: junta-${skipped === 1 ? 'o' : 'os'} outra vez.)` : ''}${fail ? ` (${fail})` : ''}`);
    } catch (e) { setSaid(`Não deu para ler (${e instanceof Error ? e.message : 'erro'}). Tenta com menos prints de cada vez.`); }
    finally { setBusy(false); }
  }
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => { const f = [...(e.clipboardData?.files ?? [])]; if (f.some((x) => x.type.startsWith('image/'))) { e.preventDefault(); readPrints(f); } };
    addEventListener('paste', onPaste);
    return () => removeEventListener('paste', onPaste);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const changes = list.filter((a) => vals[a.id]?.trim() && parseBalance(vals[a.id]) !== null);
  const bad = list.filter((a) => vals[a.id]?.trim() && parseBalance(vals[a.id]) === null);
  const rateIds = Object.keys(rates).filter((id) => list.some((a) => a.id === id && Number(a.expected_return) !== rates[id] || (a.id === id && !a.return_set_at)));
  const adds = news.filter((x) => x.on && x.name.trim() && parseBalance(x.value) !== null);
  const total = changes.length + adds.length + rateIds.length;

  async function save() {
    if (!house || !me || saving) return;
    if (bad.length) { toast(`«${bad[0].name}»: o valor escreve-se assim: 1234,56.`); return; }
    setSaving(true);
    const snaps = changes.map((a) => ({ asset_id: a.id, household_id: house.id, on_date: today, value: parseBalance(vals[a.id])! }));
    let err = '';
    if (snaps.length) { const r = await supabase.from('asset_snapshots').upsert(snaps, { onConflict: 'asset_id,on_date' }); if (r.error) err = r.error.message; }
    for (const id of rateIds) {
      const r = await supabase.from('assets').update({ expected_return: rates[id], return_set_at: new Date().toISOString() }).eq('id', id);
      if (r.error) err = r.error.message;
    }
    // As posições de cada conta (o mesmo ativo junta-se pela chave; o valor do dia fica com o custo, se se souber).
    let posSaved = 0;
    async function savePositions(assetId: string, ps: ReadPosition[]) {
      if (!ps.length) return;
      // O mesmo ativo duas vezes no print (dois blocos, duas compras): uma posição só.
      const uniq = [...new Map(ps.map((p) => [secKey(p), p])).values()];
      const hs = await supabase.from('holdings').upsert(uniq.map((p) => ({ household_id: house!.id, asset_id: assetId, key: secKey(p), name: p.name, isin: p.isin, ticker: p.ticker, kind: p.kind })), { onConflict: 'asset_id,key' }).select('id, key');
      if (hs.error) { err = hs.error.message; return; }
      const idOf = new Map((hs.data as { id: string; key: string }[]).map((h) => [h.key, h.id]));
      // Duas linhas com a mesma chave na mesma conta (ex.: o mesmo ETF em dois blocos do print) somam-se.
      const by = new Map<string, { value: number; cost: number | null; qty: number | null }>();
      for (const p of ps) { const k = secKey(p), c = by.get(k); by.set(k, c ? { value: c.value + p.value, cost: c.cost === null || p.cost === null ? null : c.cost + p.cost, qty: c.qty === null || p.qty === null ? null : c.qty + p.qty } : { value: p.value, cost: p.cost, qty: p.qty }); }
      const sn = await supabase.from('holding_snapshots').upsert([...by].filter(([k]) => idOf.has(k)).map(([k, x]) => ({ holding_id: idOf.get(k)!, household_id: house!.id, on_date: today, value: x.value.toFixed(2), cost: x.cost === null ? null : x.cost.toFixed(2), qty: x.qty })), { onConflict: 'holding_id,on_date' });
      if (sn.error) err = sn.error.message; else posSaved += by.size;
    }
    for (const a of changes) if (pos[a.id]?.length) await savePositions(a.id, pos[a.id]);
    for (const x of adds) {
      const r = await supabase.from('assets').insert({ household_id: house.id, owner_id: x.shared && partner ? null : me.id, name: x.name.trim().slice(0, 60), kind: x.kind, expected_return: x.rate ?? RETURN[x.kind], return_set_at: x.rate !== null || !yields(x.kind) ? new Date().toISOString() : null, role: null, invested: liqOf(x.kind) !== 'out' }).select('id').single();
      if (r.error) { err = r.error.message; continue; }
      const newId = (r.data as { id: string }).id;
      // Já existe: sai da lista logo, para um segundo «Guardar» (depois de um erro) não a criar outra vez.
      setNews((l) => l.filter((y) => y.key !== x.key));
      const s2 = await supabase.from('asset_snapshots').upsert({ asset_id: newId, household_id: house.id, on_date: today, value: parseBalance(x.value)! }, { onConflict: 'asset_id,on_date' });
      if (s2.error) err = s2.error.message;
      await savePositions(newId, x.positions);
    }
    setSaving(false);
    assets.reload(); snapshots.reload(); holdings.reload(); holdingSnaps.reload();
    if (err) { toast(`Ficou a meio: ${err}`); return; }
    // Com posições novas, a análise mensal da carteira corre sozinha (no máximo uma por mês; o servidor decide).
    if (posSaved) supabase.functions.invoke('portfolio-review', { body: { casa: house.id, trigger: 'mensal' } }).then(({ data }) => { if (data?.review) { reviews.reload(); toast('A análise da carteira deste mês está pronta.', { ok: true }); } }).catch(() => {});
    const n = snaps.length + adds.length;
    toast(n ? `${n} ${n === 1 ? 'valor guardado' : 'valores guardados'}. O património está em dia.` : 'Guardado.', { ok: true });
    nav('/patrimonio');
  }

  const stale = list.filter((a) => isStale(last.get(a.id) ?? null, today)).length;
  return (
    <>
      <section className="tile pane inv-read" aria-label="Ler prints do banco">
        <p className="l">{stale ? `${stale} de ${list.length} ${list.length === 1 ? 'conta precisa' : 'contas precisam'} de um valor novo.` : list.length ? 'Está tudo em dia. Mas quem manda és tu.' : 'Ainda sem contas. Cola prints do banco e a NIKKI junta-as.'}</p>
        <p className="s">Tira prints às apps do banco e das corretoras e junta-os aqui (ou cola). O Claude lê os saldos; tu confirmas antes de guardar.</p>
        <input ref={file} type="file" accept="image/*" multiple hidden onChange={(e) => { readPrints([...(e.target.files ?? [])]); e.target.value = ''; }} />
        <button type="button" className="btn quiet wide press" disabled={busy} onClick={() => file.current?.click()}><Icon n="cam" s={18} />{busy ? <span className="shimmer">{said}</span> : 'Juntar prints do banco'}</button>
        {!busy && said && <p className="s" aria-live="polite">{said}</p>}
      </section>

      {list.length > 0 && <section className="tile card rows inv" aria-label="As tuas contas">
        <div><span className="s">{partner ? 'As tuas e as dos dois' : 'As tuas contas'}</span><span className="s">valor de hoje</span></div>
        {list.map((a) => {
          const l = latest.get(a.id), on = l?.on ?? null, old = isStale(on, today);
          const pr = read[a.id], ask = needsRate(a) || (pr?.rate != null && pr.rate !== Number(a.expected_return));
          return (
            <div key={a.id} className={`inv-row${vals[a.id] ? ' set' : ''}`}>
              <span className="st2"><span>{a.name}</span><span className={`s${old ? ' warn' : ''}`}>{l ? `${money(l.v)} · ${ageLabel(on, today)}` : 'sem valor'}{pr ? ' · lido do print' : ''}</span></span>
              <span className="inv-in">
                <input className="field" inputMode="decimal" aria-label={`Valor de hoje: ${a.name}`} placeholder={l ? eur(l.v).replace(/\s/g, '') : '0,00'} value={vals[a.id] ?? ''} onChange={(e) => setVals((x) => ({ ...x, [a.id]: e.target.value }))} />
                {l && !vals[a.id] && old && <button type="button" className="tb press" onClick={() => setVals((x) => ({ ...x, [a.id]: eur(l.v).replace(/\s/g, '') }))}>Igual</button>}
              </span>
              {pos[a.id]?.length ? <PosList ps={pos[a.id]} /> : null}
              {ask && <RateAsk kind={a.kind} value={rates[a.id] ?? (needsRate(a) ? undefined : Number(a.expected_return))} onPick={(v) => setRates((x) => ({ ...x, [a.id]: v }))}
                note={pr?.rate != null && pr.rate !== Number(a.expected_return) ? `O print diz ${String(pr.rate).replace('.', ',')}% por ano (tinhas ${String(Number(a.expected_return)).replace('.', ',')}%). Qual fica?` : 'Quanto rende por ano? (está a 0%)'} />}
            </div>
          );
        })}
      </section>}

      {news.length > 0 && <section className="tile card rows inv" aria-label="Contas novas nos prints">
        <div><span className="s">Contas novas nos prints</span></div>
        {news.map((x, j) => {
          const up = (p: Partial<NewAcc>) => setNews((l) => l.map((y, k) => (k === j ? { ...y, ...p } : y)));
          return (
            <div key={x.key} className={`inv-new${x.on ? '' : ' off'}`}>
              <label className="inv-on"><input type="checkbox" checked={x.on} onChange={(e) => up({ on: e.target.checked })} /> Juntar</label>
              <input className="field" aria-label="Nome" value={x.name} onChange={(e) => up({ name: e.target.value })} maxLength={60} />
              <span className="two">
                <input className="field" inputMode="decimal" aria-label="Valor" value={x.value} onChange={(e) => up({ value: e.target.value })} />
                <select className="field" aria-label="Tipo" value={x.kind} onChange={(e) => up({ kind: e.target.value as AssetKind })}>{(Object.keys(KINDS) as AssetKind[]).map((k) => <option key={k} value={k}>{KINDS[k].name}</option>)}</select>
              </span>
              {partner && <div className="seg sm" role="group" aria-label="De quem"><button type="button" className="press" aria-pressed={!x.shared} onClick={() => up({ shared: false })}>Minha</button><button type="button" className="press" aria-pressed={x.shared} onClick={() => up({ shared: true })}>Dos dois</button></div>}
              {x.positions.length ? <PosList ps={x.positions} /> : null}
              {yields(x.kind) && <RateAsk kind={x.kind} value={x.rate} onPick={(v) => up({ rate: v })} note={x.rate === null ? 'Quanto rende por ano?' : 'Rendimento por ano (do print)'} />}
            </div>
          );
        })}
      </section>}

      {theirs.length > 0 && <p className="s">As {theirs.length} contas de {partner!.name} atualiza {partner!.name}{theirs.some((a) => isStale(last.get(a.id) ?? null, today)) ? ` (há ${theirs.filter((a) => isStale(last.get(a.id) ?? null, today)).length} com valor de há mais de um mês)` : ''}.</p>}
      <button type="button" className="btn wide press inv-save" disabled={!total || saving} onClick={save}>{saving ? 'A guardar…' : total ? `Guardar ${total === 1 ? '1 mudança' : `${total} mudanças`}` : 'Escreve um valor para guardar'} <Icon n="check" s={20} /></button>
    </>
  );
}

function Incomes({ w }: { w: W }) {
  const { open } = useOverlays();
  const { members } = useSession();
  const { incomeEntries } = useHouse();
  if (!w.incomeRows.length) return <Hint>O que entra, líquido: salário, subsídio de alimentação, extras. Com isto a NIKKI diz quanto fica e para onde vai.</Hint>;
  const today = todayStr();
  const entries = incomeEntries.rows.map((e) => ({ ...e, amount: toU(e.amount) }));
  return (
    <div className="tile card rows">{w.incomeRows.map((r) => {
      const mine = entries.filter((e) => e.income_id === r.id);
      const month = sourceMonthly({ id: r.id, mode: r.mode, amount: r.amount === null ? null : toU(r.amount), times_per_year: r.times_per_year }, entries, today);
      const how = r.mode === 'log' ? (mine.length ? `pelos registos · última a ${shortDate(mine[0].received_on)}` : 'pelos registos · ainda sem entradas') : `${eur(toU(r.amount ?? 0), 0)} € × ${r.times_per_year}`;
      return (
        <button key={r.id} className="press" onClick={() => open(r.mode === 'log' ? <IncomeLog income={r} /> : <IncomeSheet income={r} />)}>
          <span className="st2"><span>{r.label || INCOME[r.kind][0]}</span><span className="s">{members.find((m) => m.id === r.profile_id)?.name} · {how}</span></span>
          <span className="v">{money(month)}<span className="s">/mês</span></span>
        </button>
      );
    })}</div>
  );
}

/** O registo das entradas de um rendimento «pelos registos»: registar uma entrada e ver as que já entraram, por mês. */
function IncomeLog({ income }: { income: IncomeRow }) {
  const { house, me } = useSession();
  const { incomeEntries } = useHouse();
  const { open, toast } = useOverlays();
  const [amount, setAmount] = useState('');
  const [day, setDay] = useState(todayStr());
  const [err, setErr] = useState('');
  const list = incomeEntries.rows.filter((e) => e.income_id === income.id).map((e) => ({ ...e, amount: toU(e.amount) }));
  const months = entriesByMonth(list);
  const month = sourceMonthly({ id: income.id, mode: 'log', amount: null, times_per_year: 12 }, list, todayStr());
  async function add(e: FormEvent) {
    e.preventDefault(); setErr('');
    const a = parseAmount(amount);
    if (!a) return setErr('Quanto entrou? (o líquido, o que chega à conta)');
    const { error } = await supabase.from('income_entries').insert({ household_id: house!.id, income_id: income.id, received_on: day, amount: a, created_by: me!.id });
    if (error) return setErr(error.message);
    setAmount(''); incomeEntries.reload(); toast(`Entrou ${eur(toU(a), 0)} €.`, { ok: true });
  }
  async function drop(x: IncomeEntryRow) {
    const { error } = await supabase.from('income_entries').delete().eq('id', x.id);
    if (error) toast(error.message); else incomeEntries.reload();
  }
  return (
    <Sheet title={income.label || INCOME[income.kind][0]}>
      <p className="s" style={{ fontSize: 'var(--t-m)' }}>{list.length ? `Habitual: ${money(month)} por mês (média dos últimos 12 meses completos).` : 'Regista cada entrada com o dia e o valor. A média é com a NIKKI.'}</p>
      <form className="form" onSubmit={add}>
        <div className="two">
          <label>Entrou (€)<input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" autoFocus /></label>
          <label>Dia<input type="date" value={day} max={todayStr()} onChange={(e) => setDay(e.target.value)} /></label>
        </div>
        {err && <p className="err">{err}</p>}
        <button className="btn wide press">Registar entrada <Icon n="check" s={20} /></button>
      </form>
      {months.map((m) => (
        <div key={m.month} className="stack">
          <div className="wbar"><span className="s">{monthName(m.month)}{m.month.slice(0, 4) !== todayStr().slice(0, 4) ? ` ${m.month.slice(0, 4)}` : ''}{m.month === monthKey(todayStr()) ? ' · em curso' : ''}</span><span className="s">{money(m.total)}</span></div>
          <div className="tile card rows" style={{ background: 'var(--tile-2)' }}>{m.items.map((x) => (
            <div key={x.id}><span className="st2"><span>{eur(x.amount)} €</span><span className="s">{shortDate(x.received_on)}{x.note ? ` · ${x.note}` : ''}</span></span><button type="button" className="tb press" aria-label={`Apagar a entrada de ${shortDate(x.received_on)}`} onClick={() => drop(x as unknown as IncomeEntryRow)}><Icon n="close" s={16} /></button></div>
          ))}</div>
        </div>
      ))}
      <button className="back press" onClick={() => open(<IncomeSheet income={income} />)}>Mudar este rendimento</button>
    </Sheet>
  );
}

// ───────────── folhas ─────────────

function Sheet({ title, children }: { title: string; children: ReactNode }) {
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}><p className="l">{title}</p>{children}</div>;
}

function AssetSheet({ asset, role: presetRole }: { asset?: AssetRow & { value?: number }; role?: FundRole }) {
  const { me, partner, house } = useSession();
  const { assets, snapshots } = useHouse();
  const { close, toast } = useOverlays();
  const [name, setName] = useState(asset?.name ?? '');
  const [kind, setKind] = useState<AssetKind>((asset?.kind as AssetKind) ?? (presetRole ? 'remunerada' : 'etf'));
  const [owner, setOwner] = useState<string | null>(asset ? asset.owner_id : partner ? null : me!.id);
  const [value, setValue] = useState(asset?.value ? eur(asset.value).replace(/\s/g, '') : '');
  const [ret, setRet] = useState(asset ? String(asset.expected_return).replace('.', ',') : String(RETURN[(presetRole ? 'remunerada' : 'etf')]).replace('.', ','));
  const [role, setRole] = useState<FundRole | null>((asset?.role === 'both' ? 'emergency' : asset?.role) ?? presetRole ?? null);
  const [on, setOn] = useState(todayStr());
  const [err, setErr] = useState('');
  const log = asset ? snapshots.rows.filter((s) => s.asset_id === asset.id).sort((a, b) => (a.on_date < b.on_date ? 1 : -1)) : [];
  const liq = liqOf(kind);
  const fr = role;
  const check = fr ? fundCheck(kind, fr) : null;
  const pickKind = (k: AssetKind) => { setKind(k); if (!asset) setRet(String(RETURN[k]).replace('.', ',')); };

  async function save(e: FormEvent) {
    e.preventDefault(); setErr('');
    const v = parseBalance(value), r = Number(ret.replace(',', '.'));
    if (!name.trim()) return setErr('Falta o nome (ex.: Conta poupança, ETF World).');
    if (v === null) return setErr('Falta o valor (ex.: 1234,56).');
    if (!on || on > todayStr()) return setErr('O dia do valor não pode ser depois de hoje.');
    if (!Number.isFinite(r) || r < -20 || r > 30) return setErr('O retorno estimado vai de −20% a 30% por ano.');
    // O papel de fundo só o escolhe quem é dono (ou qualquer um dos dois, se for partilhado).
    const keepRole = partner && owner === partner.id ? (asset?.owner_id === owner ? asset.role : null) : role;
    // Guardar com o rendimento à vista conta como confirmado: a NIKKI deixa de perguntar.
    const row = { household_id: house!.id, owner_id: owner, name: name.trim(), kind, expected_return: r, return_set_at: new Date().toISOString(), role: liq === 'out' ? null : keepRole, invested: liq !== 'out' };
    let id = asset?.id;
    if (id) { const { error } = await supabase.from('assets').update(row).eq('id', id); if (error) return setErr(error.message); }
    else { const { data, error } = await supabase.from('assets').insert(row).select('id').single(); if (error) return setErr(error.message); id = (data as { id: string }).id; }
    // Cada valor novo fica registado com o dia (é daqui que sai a evolução do património).
    if (!asset || toU(v) !== asset.value || on !== todayStr()) {
      const { error } = await supabase.from('asset_snapshots').upsert({ asset_id: id, household_id: house!.id, on_date: on, value: v }, { onConflict: 'asset_id,on_date' });
      if (error) return setErr(error.message);
    }
    assets.reload(); snapshots.reload(); close(); toast(asset ? 'Guardado.' : `${name.trim()} juntou-se ao património.`, { ok: true });
  }
  // Um valor errado sai do histórico (com «Desfazer»); fica sempre pelo menos um.
  async function dropValue(x: { on_date: string; value: number | string }) {
    const { error } = await supabase.from('asset_snapshots').delete().eq('asset_id', asset!.id).eq('on_date', x.on_date);
    if (error) { toast(error.message); return; }
    snapshots.reload();
    toast(`Valor de ${day(x.on_date)} apagado.`, { undo: async () => { await supabase.from('asset_snapshots').insert({ asset_id: asset!.id, household_id: house!.id, on_date: x.on_date, value: x.value }); snapshots.reload(); } });
  }
  async function archive() {
    const { error } = await supabase.from('assets').update({ archived: true }).eq('id', asset!.id);
    if (error) { toast(error.message); return; }
    assets.reload(); close(); toast('Saiu do património. Os valores antigos ficam na história.');
  }
  const valueRow = (
    <div className="two">
      <label>{asset ? 'Valor de hoje (€)' : 'Valor (€)'}<input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder="0,00" /></label>
      <label>No dia<input type="date" value={on} max={todayStr()} onChange={(e) => setOn(e.target.value)} /></label>
    </div>
  );
  const owners: [string | null, string][] = [[me!.id, 'Meu'], ...(partner ? [[partner.id, `De ${partner.name}`], [null, 'Dos dois']] as [string | null, string][] : [])];
  return (
    <Sheet title={asset ? asset.name : presetRole ? ROLE[presetRole] : 'Juntar ao património'}>
      <form className="form" onSubmit={save}>
        {asset && valueRow}
        <label>Nome<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Conta poupança, ETF World" maxLength={60} /></label>
        <div className="chips" role="group" aria-label="Tipo">{(Object.keys(KINDS) as AssetKind[]).map((k) => <button key={k} type="button" className="press" aria-pressed={kind === k} onClick={() => pickKind(k)}>{KINDS[k].name}</button>)}</div>
        {owners.length > 1 && <div className="seg" role="group" aria-label="De quem">{owners.map(([id, l]) => <button key={l} type="button" className="press" aria-pressed={owner === id} onClick={() => setOwner(id)}>{l}</button>)}</div>}
        {!asset && valueRow}
        {liq !== 'out' && <label>Retorno estimado (%/ano)<input inputMode="decimal" value={ret} onChange={(e) => setRet(e.target.value)} /></label>}
        {liq === 'out' ? <Hint>Fica registado, mas fora das contas: é para viver, não para pagar o supermercado.</Hint> : partner && owner === partner.id ? <p className="s">É de {partner.name}: só {partner.name} pode escolher se é um fundo. Nos teus fundos entra só o que é teu ou dos dois.</p> : <>
          <div className="seg" role="group" aria-label="Papel">
            <button type="button" className="press" aria-pressed={role === null} onClick={() => setRole(null)}>Investimento</button>
            <button type="button" className="press" aria-pressed={role === 'emergency'} onClick={() => setRole('emergency')}>Emergência</button>
            <button type="button" className="press" aria-pressed={role === 'cushion'} onClick={() => setRole('cushion')}>Imprevistos</button>
          </div>
          {check && <p className={check.ok ? 's' : 'err'}>{check.ok ? (role === 'emergency' && liq === 'now' ? 'Conta como fundo de emergência. O que passar da meta é o fundo para imprevistos: não precisas de outra conta.' : `Conta como ${ROLE[fr!].toLowerCase()}.`) : `Não conta como ${ROLE[fr!].toLowerCase()}: ${check.why}. Melhor ${WHERE[fr!]}.`}</p>}
        </>}
        {err && <p className="err">{err}</p>}
        <button className="btn wide press">Guardar <Icon n="check" s={20} /></button>
      </form>
      {log.length > 0 && <details className="gym-table" open={log.length <= 6}><summary className="s">Valores registados ({log.length})</summary>
        <table><thead><tr><th>Dia</th><th>Valor</th></tr></thead>
          <tbody>{log.map((s) => <tr key={s.on_date}><td>{day(s.on_date)}</td><td>{money(toU(s.value))}</td><td>{log.length > 1 && <button type="button" className="x-btn press" aria-label={`Apagar o valor de ${day(s.on_date)}`} onClick={() => dropValue(s)}><Icon n="close" s={12} /></button>}</td></tr>)}</tbody></table>
      </details>}
      {asset && <button className="back press" onClick={archive}>Retirar do património</button>}
    </Sheet>
  );
}

function ChooseFund({ role }: { role: FundRole }) {
  const { assets } = useHouse();
  const { open, close, toast } = useOverlays();
  const { me } = useSession();
  // Só o que é teu ou partilhado: o que é do outro não pode ser o teu fundo (nem o dele pode ser escolhido por ti).
  const list = assets.rows.filter((a) => !a.archived && liqOf(a.kind) !== 'out' && !a.role && (a.owner_id === me?.id || a.owner_id === null));
  async function pick(a: AssetRow) {
    const { error } = await supabase.from('assets').update({ role }).eq('id', a.id);
    if (error) { toast(error.message); return; }
    assets.reload(); close();
    const c = fundCheck(a.kind, role);
    toast(c.ok ? `${a.name}: ${ROLE[role].toLowerCase()}.` : `${a.name} não conta: ${c.why}.`, { ok: c.ok });
  }
  return (
    <Sheet title={role === 'emergency' ? 'Onde está o fundo de emergência?' : 'Onde está o fundo para imprevistos?'}>
      <p className="s" style={{ fontSize: 'var(--t-m)' }}>{role === 'emergency' ? 'Doze meses de despesa, para os dias maus a sério.' : 'Pelo menos 2 000 € por adulto e 500 € por filho, para o que avaria sem avisar.'} A NIKKI vê pelo tipo de conta se pode contar.</p>
      {list.length > 0 && <div className="tile card rows" style={{ background: 'var(--tile-2)' }}>{list.map((a) => {
        const c = fundCheck(a.kind, role);
        return <button key={a.id} className="press" onClick={() => pick(a)}><span className="st2"><span>{a.name}</span><span className="s">{KINDS[a.kind as AssetKind]?.name} · {c.ok ? 'pode ser' : 'não conta'}</span></span><Icon n="arrow" s={16} /></button>;
      })}</div>}
      <button className="btn wide press" onClick={() => open(<AssetSheet role={role} />)}>Registar a conta do fundo <Icon n="arrow" s={20} /></button>
      <p className="s">Ainda não existe? Guarda-se {WHERE[role]}.</p>
    </Sheet>
  );
}

function IncomeSheet({ income }: { income?: IncomeRow }) {
  const { me, partner, house } = useSession();
  const { incomes } = useHouse();
  const { close, toast } = useOverlays();
  const [who, setWho] = useState(income?.profile_id ?? me!.id);
  const [kind, setKind] = useState<IncomeRow['kind']>(income?.kind ?? 'salario');
  const [amount, setAmount] = useState(income?.amount != null ? String(income.amount).replace('.', ',') : '');
  const [times, setTimes] = useState(income?.times_per_year ?? 14);
  const [mode, setMode] = useState<IncomeRow['mode']>(income?.mode ?? 'fixed');
  const [err, setErr] = useState('');
  async function save(e: FormEvent) {
    e.preventDefault(); setErr('');
    const a = mode === 'fixed' ? parseAmount(amount) : null;
    if (mode === 'fixed' && !a) return setErr('Indica o valor líquido de cada pagamento.');
    const row = { household_id: house!.id, profile_id: who, kind, mode, amount: a, times_per_year: mode === 'fixed' ? times : 12, updated_at: new Date().toISOString() };
    const { error } = income ? await supabase.from('incomes').update(row).eq('id', income.id) : await supabase.from('incomes').insert(row);
    if (error) return setErr(error.message);
    incomes.reload(); close(); toast(mode === 'log' ? 'Guardado. Agora é ir registando as entradas.' : 'Rendimento guardado.', { ok: true });
  }
  async function remove() {
    const { error } = await supabase.from('incomes').delete().eq('id', income!.id);
    if (error) { toast(error.message); return; }
    incomes.reload(); close(); toast('Rendimento retirado.');
  }
  return (
    <Sheet title={income ? INCOME[income.kind][0] : 'Juntar rendimento'}>
      <form className="form" onSubmit={save}>
        {partner && <div className="seg" role="group" aria-label="De quem"><button type="button" className="press" aria-pressed={who === me!.id} onClick={() => setWho(me!.id)}>Meu</button><button type="button" className="press" aria-pressed={who === partner.id} onClick={() => setWho(partner.id)}>De {partner.name}</button></div>}
        <div className="chips" role="group" aria-label="Tipo">{(Object.keys(INCOME) as IncomeRow['kind'][]).map((k) => <button key={k} type="button" className="press" aria-pressed={kind === k} onClick={() => { setKind(k); if (!income) setTimes(INCOME[k][1]); }}>{INCOME[k][0]}</button>)}</div>
        <div className="seg" role="group" aria-label="Como se conta"><button type="button" className="press" aria-pressed={mode === 'fixed'} onClick={() => setMode('fixed')}>Valor fixo</button><button type="button" className="press" aria-pressed={mode === 'log'} onClick={() => setMode('log')}>Pelos registos</button></div>
        {mode === 'fixed' ? <>
          <label>Valor líquido de cada pagamento (€)<input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" /></label>
          <div className="chips" role="group" aria-label="Vezes por ano">{[14, 13, 12, 11].map((n) => <button key={n} type="button" className="press" aria-pressed={times === n} onClick={() => setTimes(n)}>{n}× por ano</button>)}</div>
          <p className="s">{kind === 'salario' ? 'Em Portugal o salário vem 14 vezes (com os subsídios de férias e de Natal). Viva Portugal.' : kind === 'alimentacao' ? 'O subsídio de alimentação vem 11 vezes: nas férias, ao que parece, não se come.' : 'Quantas vezes por ano entra.'}</p>
        </> : <Hint>Para o que varia (horas extra, prémios, recibos verdes): registas cada entrada e a NIKKI usa a média dos últimos 12 meses.</Hint>}
        {err && <p className="err">{err}</p>}
        <button className="btn wide press">Guardar <Icon n="check" s={20} /></button>
      </form>
      {income && <button className="back press" onClick={remove}>Retirar este rendimento</button>}
    </Sheet>
  );
}
