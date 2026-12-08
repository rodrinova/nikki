// O Natal: a lista de prendas a dar (para quem, o quê, comprada, preço), o orçamento da casa e o que já se gastou,
// e o que se deu a cada pessoa nos anos anteriores (para não repetir). A prenda para alguém da casa é secreta: essa
// pessoa nunca a vê, nem o preço, nem a despesa (fica «só minha»), e não entra no total.
// A prenda comprada procura a despesa que lhe corresponde; se não houver, a NIKKI pergunta se a quer registar.
import { useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { useSession } from '@/data/session';
import { useHouse } from '@/data/house';
import { useOverlays } from '@/ui/overlays';
import { Icon } from '@/ui/Icon';
import { eur, parseAmount, toU } from '@/lib/money';
import { todayStr } from '@/lib/dates';
import { ideasFor, matchExpense, pastFor, peopleIn, perPerson, publicTotal, xmasYear, type XGift } from '@/lib/xmas';
import { ExpenseSheet } from './Money';
import { useN2 } from '@/n2/shell';
import { Masthead } from '@/n2/N2';

const first = (n?: string) => (n ?? '').split(' ')[0];
const euro = (v: number) => `${eur(toU(v), v % 1 ? 2 : 0)} €`;

/** O Natal deste ano (a ocasião) e uma forma de o criar na primeira vez. */
export function useNatal() {
  const { house } = useSession();
  const { occasions } = useHouse();
  const year = xmasYear(todayStr());
  const occ = occasions.rows.find((o) => o.kind === 'natal' && o.on_date?.slice(0, 4) === String(year)) ?? null;
  const ensure = async (): Promise<string | null> => {
    if (occ) return occ.id;
    if (!house) return null;
    const { data, error } = await supabase.from('occasions').insert({ household_id: house.id, name: `Natal ${year}`, kind: 'natal', on_date: `${year}-12-25`, purchase: true }).select('id').single();
    if (error) return null;
    await occasions.reload();
    return (data as { id: string }).id;
  };
  const yearOf = (id: string) => { const o = occasions.rows.find((x) => x.id === id); return o?.on_date ? Number(o.on_date.slice(0, 4)) : null; };
  return { year, occ, ensure, yearOf };
}

/** A prenda comprada: liga-se à despesa que bate certo ou pergunta se se regista. */
export function useBuy() {
  const { expenses, xmas } = useHouse();
  const { open, toast } = useOverlays();
  const { year, occ } = useNatal();
  return async (g: XGift, price: number | null) => {
    const linked = new Set(xmas.rows.map((x) => x.expense_id).filter(Boolean) as string[]);
    const m = price ? matchExpense({ ...g, price }, expenses.rows, year, linked) : null;
    if (m) {
      await supabase.from('xmas_gifts').update({ bought: true, price, expense_id: m.id }).eq('id', g.id);
      if (!m.occasion_id && occ) await supabase.from('expenses').update({ occasion_id: occ.id, ...(g.secret_for ? { split: 'mine', other_id: null, payer_share: null } : {}) }).eq('id', m.id);
      xmas.reload(); expenses.reload();
      return toast(`Ligada à despesa de ${m.note || 'prenda'} (${euro(Number(m.amount))}).`, { ok: true });
    }
    await supabase.from('xmas_gifts').update({ bought: true, price }).eq('id', g.id);
    xmas.reload();
    if (!price) return;
    // Sem despesa que bata certo: abre já a folha da despesa, preenchida (de quem é, partilhada ou não, confirma-se lá).
    toast(`Regista a despesa de ${euro(price)}: fica nas despesas de Natal (extraordinárias).`);
    open(<ExpenseSheet init={{ text: `${String(price).replace('.', ',')} Prenda ${g.to_name}${g.item ? ` ${g.item}` : ''}`.slice(0, 80), occ: occ?.id, split: g.secret_for ? 'mine' : undefined, giftId: g.id }} />);
  };
}

/** As ideias para uma pessoa: juntar, escolher (passa a ser a prenda e sai da lista) ou apagar. Ficam de ano para ano. */
function Ideas({ name, secret, onPick }: { name: string; secret: string | null; onPick?: (idea: string) => void }) {
  // Não é um <form>: está dentro do cartão da pessoa (que é um form) e um form dentro de outro submetia o de fora.
  const { house } = useSession();
  const { ideas } = useHouse();
  const { toast } = useOverlays();
  const [t, setT] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [et, setEt] = useState('');
  const list = ideasFor(name, ideas.rows);
  async function add() {
    if (!t.trim() || !house) return;
    const v = t.trim().slice(0, 120);
    setT('');
    const { error } = await supabase.from('gift_ideas').insert({ household_id: house.id, to_name: name.trim().slice(0, 60), idea: v, secret_for: secret });
    if (error) { setT(v); return toast(error.message); }
    ideas.reload();
  }
  async function saveEdit(id: string) {
    const v = et.trim().slice(0, 120);
    setEditing(null);
    if (!v) return drop(id);
    const { error } = await supabase.from('gift_ideas').update({ idea: v }).eq('id', id);
    if (error) return toast(error.message);
    ideas.reload();
  }
  const drop = async (id: string) => { await supabase.from('gift_ideas').delete().eq('id', id); ideas.reload(); };
  const enter = (f: () => void) => (e: React.KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') { e.preventDefault(); f(); } };
  return (
    <section className="stack natal-ideas" aria-label={`Ideias para ${name}`}>
      <span className="s">Ideias para {name}{secret ? ' (só tu vês)' : ''}</span>
      {list.length > 0 && <ul>{list.map((i) => (
        <li key={i.id}>
          {editing === i.id
            ? <input className="field" autoFocus value={et} onChange={(e) => setEt(e.target.value)} onKeyDown={enter(() => void saveEdit(i.id))} onBlur={() => void saveEdit(i.id)} maxLength={120} aria-label="Editar a ideia" enterKeyHint="done" />
            : <button type="button" className="natal-idea press" onClick={() => { setEditing(i.id); setEt(i.idea); }} aria-label={`Editar a ideia ${i.idea}`}>{i.idea}</button>}
          {onPick && editing !== i.id && <button type="button" className="tb press" onClick={async () => { onPick(i.idea); await drop(i.id); }}>Escolher</button>}
          {editing !== i.id && <button type="button" className="tb quiet press" aria-label={`Apagar a ideia ${i.idea}`} onClick={() => void drop(i.id)}>×</button>}
        </li>
      ))}</ul>}
      <div className="add-row">
        <input className="field" value={t} onChange={(e) => setT(e.target.value)} onKeyDown={enter(() => void add())} onBlur={() => void add()} placeholder="Uma ideia (ex.: luvas de pele)" maxLength={120} aria-label="Nova ideia" enterKeyHint="done" />
        <button type="button" className="tb press" aria-label="Juntar ideia" onMouseDown={(e) => e.preventDefault()} onClick={() => void add()}><Icon n="plus" s={18} /></button>
      </div>
    </section>
  );
}

/** A pessoa aberta: tudo editável (nome, prenda, preço, comprada), as ideias e o que se deu nos anos anteriores. */
function GiftCard({ g, done }: { g: XGift; done: () => void }) {
  const { xmas } = useHouse();
  const { toast } = useOverlays();
  const { year, yearOf } = useNatal();
  const buy = useBuy();
  const [name, setName] = useState(g.to_name);
  const [item, setItem] = useState(g.item ?? '');
  const [price, setPrice] = useState(g.price === null ? '' : String(g.price).replace('.', ','));
  const past = pastFor(g.to_name, xmas.rows, yearOf, year);
  // Grava sozinho ao sair de cada campo (e ao escolher uma ideia): não é preciso carregar em nada.
  async function persist(over: { name?: string; item?: string; price?: string } = {}) {
    const n = (over.name ?? name).trim(), it = (over.item ?? item).trim(), pr = (over.price ?? price).trim();
    if (!n) return toast('Falta o nome.');
    const p = pr ? parseAmount(pr) : null;
    if (n === g.to_name && (it || null) === (g.item ?? null) && (p === null ? null : Number(p)) === (g.price === null ? null : Number(g.price))) return;
    const { error } = await supabase.from('xmas_gifts').update({ to_name: n.slice(0, 60), item: it.slice(0, 80) || null, price: p }).eq('id', g.id);
    if (error) return toast(error.message);
    xmas.reload();
  }
  async function save(e: FormEvent) { e.preventDefault(); await persist(); done(); }
  return (
    <form className="natal-card-open" onSubmit={save} autoComplete="off">
      {!g.secret_for && <input className="field" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => void persist()} maxLength={60} aria-label="Para quem" placeholder="Para quem" />}
      <div className="natal-two">
        <input className="field" value={item} onChange={(e) => setItem(e.target.value)} onBlur={() => void persist()} placeholder="O quê" maxLength={80} aria-label="O quê" />
        <input className="field" value={price} onChange={(e) => setPrice(e.target.value)} onBlur={() => void persist()} placeholder="€" inputMode="decimal" aria-label="Preço" />
      </div>
      <Ideas name={g.to_name} secret={g.secret_for} onPick={(x) => { setItem(x); void persist({ item: x }); }} />
      {past.length > 0 && <section className="natal-past" aria-label="Anos anteriores">
        <span className="s">Anos anteriores</span>
        <ul>{past.map((x, k) => <li key={k}><span className="num">{x.year}</span><span>{x.item ?? 'prenda'}</span><span className="num">{x.price ? euro(x.price) : ''}</span></li>)}</ul>
      </section>}
      <div className="natal-acts">
        <button className="btn press">Fechar</button>
        {!g.bought
          ? <button type="button" className="btn accent press" onClick={async () => { await persist(); done(); await buy({ ...g, to_name: name.trim() || g.to_name, item: item.trim() || null }, price.trim() ? Number(parseAmount(price)) : null); }}><Icon n="check" s={16} /> Comprada</button>
          : <button type="button" className="btn quiet press" onClick={async () => { await supabase.from('xmas_gifts').update({ bought: false, expense_id: null }).eq('id', g.id); xmas.reload(); }}>Ainda não comprada</button>}
        <button type="button" className="tb quiet press" onClick={async () => { await supabase.from('xmas_gifts').delete().eq('id', g.id); xmas.reload(); done(); toast('Apagada.'); }}>Apagar</button>
      </div>
    </form>
  );
}

function BudgetSheet({ id, budget }: { id: string; budget: number | null }) {
  const { occasions } = useHouse();
  const { close, toast } = useOverlays();
  const [v, setV] = useState(budget ? String(budget) : '');
  return (
    <form className="stack" onSubmit={async (e) => { e.preventDefault(); const { error } = await supabase.from('occasions').update({ budget: v.trim() ? parseAmount(v) : null }).eq('id', id); if (error) return toast(error.message); occasions.reload(); close(); }}>
      <p className="l">Orçamento de Natal</p>
      <p className="s">Quanto contam gastar em prendas este ano, os dois. As prendas secretas não entram nas contas.</p>
      <input className="field" value={v} onChange={(e) => setV(e.target.value)} placeholder="ex.: 600" inputMode="decimal" autoFocus aria-label="Orçamento" />
      <button className="btn wide press">Guardar</button>
    </form>
  );
}

export function NatalScreen() {
  useN2();
  const { me, members, house } = useSession();
  const { xmas, expenses, ideas } = useHouse();
  const { open, close, toast } = useOverlays();
  const { year, occ, ensure, yearOf } = useNatal();
  const buy = useBuy();
  const [to, setTo] = useState(''), [item, setItem] = useState(''), [price, setPrice] = useState('');
  const [secret, setSecret] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const others = members.filter((m) => m.id !== me?.id);
  const list = useMemo(() => (occ ? xmas.rows.filter((g) => g.occasion_id === occ.id) : []).sort((a, b) => Number(a.bought) - Number(b.bought) || a.to_name.localeCompare(b.to_name)), [xmas.rows, occ]);
  const total = publicTotal(list.filter((g) => g.bought));
  const linked = new Set(xmas.rows.map((g) => g.expense_id).filter(Boolean) as string[]);
  const extra = occ ? expenses.rows.filter((e) => e.occasion_id === occ.id && !linked.has(e.id)).reduce((t, e) => t + Number(e.amount), 0) : 0;
  const mineSecret = list.filter((g) => g.secret_for && g.created_by === me?.id && g.price !== null).reduce((t, g) => t + Number(g.price), 0);
  const budget = occ?.budget ? Number(occ.budget) : null;
  const spent = total + extra;
  const pp = useMemo(() => perPerson(xmas.rows, yearOf, year), [xmas.rows, yearOf, year]);
  async function add(e: FormEvent) {
    e.preventDefault();
    const name = (secret ? first(others.find((m) => m.id === secret)?.name) : to.trim()).slice(0, 60);
    if (!name || !house) return;
    const id = await ensure();
    if (!id) return toast('Não deu para criar o Natal deste ano.');
    const p = price.trim() ? parseAmount(price) : null;
    const { data: row, error } = await supabase.from('xmas_gifts').insert({ household_id: house.id, occasion_id: id, to_name: name, item: item.trim().slice(0, 80) || null, price: p, secret_for: secret }).select('*').single();
    if (error) return toast(error.message);
    setTo(''); setItem(''); setPrice(''); setSecret(null); xmas.reload();
    // Com preço, pode já estar comprada: se sim, liga à despesa (ou abre a folha da despesa para a registar).
    if (p && row) open(
      <div className="stack">
        <p className="l">Já está comprada?</p>
        <p className="s">{name}{item.trim() ? ` · ${item.trim()}` : ''} · {euro(Number(p))}. Se sim, passa para as despesas de Natal: escolhes lá se é tua ou partilhada.</p>
        <button type="button" className="btn accent wide press" onClick={async () => { close(); await buy(row as XGift, Number(p)); }}>Sim, já comprei</button>
        <button type="button" className="btn quiet wide press" onClick={close}>Ainda não</button>
      </div>,
    );
  }
  return (
    <div className="n2-page n2v natal">
      <Masthead />
      <header className="natal-top">
        <span className="cd-h"><span>Natal {year}</span></span>
        <span className="natal-v"><span className="num">{euro(spent)}</span><small>{budget ? `de ${euro(budget)}` : 'gastos em prendas'}</small></span>
        {budget ? <div className="natal-bar" role="img" aria-label={`${Math.round((spent / budget) * 100)}% do orçamento`}><i style={{ width: `${Math.min(100, (spent / budget) * 100)}%` }} className={spent > budget ? 'over' : ''} /></div> : null}
        <span className="s">{list.filter((g) => g.bought).length} de {list.length} compradas{extra ? ` · ${euro(extra)} noutras despesas de Natal` : ''}</span>
        {pp.ref !== null && <span className="s natal-pp">Por pessoa: {pp.cur !== null ? <><b>{euro(Math.round(pp.cur))}</b> este ano · </> : ''}~{euro(Math.round(pp.ref))} nos anteriores, já com a inflação{pp.diff !== null && pp.diff !== 0 ? <span className={pp.diff > 0 ? 'up' : 'down'}> · {pp.diff > 0 ? '↑' : '↓'} {Math.abs(pp.diff)}%</span> : ''}</span>}
        {pp.byYear.length > 0 && <span className="s natal-years">{pp.byYear.slice(-3).map((y) => `${y.year}: ${y.n} ${y.n === 1 ? 'prenda' : 'prendas'}${y.people > y.n ? ` para ${y.people} pessoas` : ''}, ${euro(Math.round(y.total))}`).join(' · ')}</span>}
        {mineSecret > 0 && <span className="s natal-secret"><Icon n="gift" s={13} /> As tuas secretas: {euro(mineSecret)}. Só tu vês, fora das contas.</span>}
        <button type="button" className="tb quiet press" onClick={async () => { const id = await ensure(); if (id) open(<BudgetSheet id={id} budget={budget} />); }}>{budget ? 'Mudar o orçamento' : 'Pôr um orçamento'}</button>
      </header>

      <form className="natal-add tile" onSubmit={add} autoComplete="off">
        {others.length > 0 && <div className="seg sm" role="group" aria-label="Para alguém da casa (secreta)">
          <button type="button" className="press" aria-pressed={!secret} onClick={() => setSecret(null)}>Outra pessoa</button>
          {others.map((m) => <button key={m.id} type="button" className="press" aria-pressed={secret === m.id} onClick={() => setSecret(m.id)}>{first(m.name)} · secreta</button>)}
        </div>}
        {!secret && <input className="field" value={to} onChange={(e) => setTo(e.target.value)} placeholder="Para quem (ex.: Mãe)" maxLength={60} aria-label="Para quem" />}
        <div style={{ display: 'flex', gap: 8 }}>
          <input className="field" style={{ flex: 2 }} value={item} onChange={(e) => setItem(e.target.value)} placeholder="O quê (opcional)" maxLength={80} aria-label="O quê" />
          <input className="field" style={{ flex: 1 }} value={price} onChange={(e) => setPrice(e.target.value)} placeholder="€" inputMode="decimal" aria-label="Preço" />
        </div>
        {secret && <p className="s">{first(others.find((m) => m.id === secret)?.name)} nunca vê esta prenda, nem o preço.</p>}
        <button className="btn wide press">Juntar <Icon n="plus" s={18} /></button>
      </form>

      {list.length === 0 ? <p className="s">Ainda sem prendas. Começa pelas pessoas: o resto vem depois.</p> : (
        <ul className="natal-list">
          {list.map((g) => {
            const nIdeas = ideasFor(g.to_name, ideas.rows).length;
            const isOpen = openId === g.id;
            return (
              <li key={g.id} className={`${g.bought ? 'done' : ''}${isOpen ? ' open' : ''}`}>
                <div className="natal-line">
                  <button type="button" className="tick press" role="checkbox" aria-checked={g.bought} aria-label={`${g.bought ? 'Comprada' : 'Por comprar'}: ${g.to_name}`}
                    onClick={async () => { if (g.bought) { await supabase.from('xmas_gifts').update({ bought: false, expense_id: null }).eq('id', g.id); xmas.reload(); } else if (g.price === null) setOpenId(g.id); else await buy(g, Number(g.price)); }}><i /></button>
                  <button type="button" className="natal-row press" aria-expanded={isOpen} onClick={() => setOpenId(isOpen ? null : g.id)}>
                    <b>{g.to_name}</b>{g.secret_for && <span className="natal-lock">secreta</span>}
                    <span className="s">{[peopleIn(g.to_name) > 1 ? `${peopleIn(g.to_name)} pessoas` : '', g.item ?? (nIdeas ? `${nIdeas} ${nIdeas === 1 ? 'ideia' : 'ideias'}` : '')].filter(Boolean).join(' · ')}</span>
                  </button>
                  <span className="num natal-p">{g.price !== null ? euro(Number(g.price)) : ''}</span>
                </div>
                {isOpen && <GiftCard g={g} done={() => setOpenId(null)} />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Depois de uma despesa de Natal registada fora da lista: para quem foi (liga-a a uma prenda ou cria uma). */
export function GiftPick({ expenseId, amount, note }: { expenseId: string; amount: number; note: string }) {
  const { me, members, house } = useSession();
  const { xmas, expenses } = useHouse();
  const { close, toast } = useOverlays();
  const { occ } = useNatal();
  const [name, setName] = useState('');
  const others = members.filter((m) => m.id !== me?.id);
  const open = occ ? xmas.rows.filter((g) => g.occasion_id === occ.id && !g.bought).sort((a, b) => Number(Number(b.price) === amount) - Number(Number(a.price) === amount)) : [];
  const link = async (g: XGift) => {
    await supabase.from('xmas_gifts').update({ bought: true, price: amount, expense_id: expenseId }).eq('id', g.id);
    if (g.secret_for) await supabase.from('expenses').update({ split: 'mine', other_id: null, payer_share: null }).eq('id', expenseId);
    xmas.reload(); expenses.reload(); close(); toast(`Prenda ${g.to_name}: comprada.`, { ok: true });
  };
  const create = async (to: string, secret: string | null) => {
    if (!occ || !house || !to.trim()) return;
    const { error } = await supabase.from('xmas_gifts').insert({ household_id: house.id, occasion_id: occ.id, to_name: to.trim().slice(0, 60), item: note.slice(0, 80) || null, price: amount, bought: true, expense_id: expenseId, secret_for: secret });
    if (error) return toast(error.message);
    if (secret) await supabase.from('expenses').update({ split: 'mine', other_id: null, payer_share: null }).eq('id', expenseId);
    xmas.reload(); expenses.reload(); close(); toast(`Prenda ${to.trim()}: na lista de Natal.`, { ok: true });
  };
  return (
    <div className="stack">
      <p className="l">Para quem é?</p>
      <p className="s">{euro(amount)} entrou nas despesas de Natal. Diz para quem é e fica na lista de prendas.</p>
      {open.length > 0 && <div className="tile card rows">{open.slice(0, 6).map((g) => <button key={g.id} type="button" className="press" onClick={() => void link(g)}><span className="st2"><span>{g.to_name}{g.secret_for ? ' · secreta' : ''}</span><span className="s">{g.item ?? ''}{g.price !== null ? ` · ${euro(Number(g.price))}` : ''}</span></span><Icon n="arrow" s={16} /></button>)}</div>}
      {others.map((m) => <button key={m.id} type="button" className="btn quiet wide press" onClick={() => void create(first(m.name), m.id)}>Para {first(m.name)} (secreta)</button>)}
      <form style={{ display: 'flex', gap: 8 }} onSubmit={(e) => { e.preventDefault(); void create(name, null); }}>
        <input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="Outra pessoa" maxLength={60} aria-label="Para quem" style={{ flex: 1 }} />
        <button className="tb press" aria-label="Juntar"><Icon n="plus" s={18} /></button>
      </form>
      <button type="button" className="tb quiet press" style={{ alignSelf: 'center' }} onClick={close}>Não é prenda (decoração, ceia…)</button>
    </div>
  );
}

/** O cartão do Natal (só na época): quantas prendas faltam e o orçamento. */
export function NatalCard() {
  const { xmas } = useHouse();
  const { year, occ } = useNatal();
  const list = occ ? xmas.rows.filter((g) => g.occasion_id === occ.id) : [];
  const spent = publicTotal(list.filter((g) => g.bought));
  const budget = occ?.budget ? Number(occ.budget) : null;
  const left = list.filter((g) => !g.bought).length;
  return (
    <Link to="/natal" className="natal-card press">
      <span className="natal-c-h">Natal {year}</span>
      <span className="natal-c-v">{list.length ? (left ? `${left} ${left === 1 ? 'prenda' : 'prendas'} por comprar` : 'Prendas todas compradas') : 'A lista de prendas'}</span>
      <span className="s">{list.length ? `${euro(spent)}${budget ? ` de ${euro(budget)}` : ' gastos'}` : 'Para quem, o quê e quanto. As da casa ficam secretas.'}</span>
      {budget ? <span className="natal-bar"><i style={{ width: `${Math.min(100, (spent / budget) * 100)}%` }} className={spent > budget ? 'over' : ''} /></span> : null}
    </Link>
  );
}
