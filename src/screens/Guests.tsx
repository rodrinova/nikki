import { useEffect, useState, type FormEvent } from 'react';
import { supabase } from '@/lib/supabase';
import { useSession } from '@/data/session';
import type { EventRow } from '@/data/house';
import { useOverlays } from '@/ui/overlays';
import { Icon } from '@/ui/Icon';
import { STATUS_LABEL, bestEmail, isApple, validEmail, whenLabel, type GuestStatus } from '@/lib/invite';

interface Guest { id: string; name: string; email: string | null; via: 'link' | 'email'; status: GuestStatus }
interface Pick { name: string; email: string }
type ContactsNav = Navigator & { contacts?: { select(props: string[], o: { multiple: boolean }): Promise<{ name?: string[]; email?: string[] }[]> } };

/**
 * Convidados de fora da casa, dentro de um evento: partilhar o link (WhatsApp, SMS…) e convidar por e-mail (dos
 * contactos do telemóvel). O convite por e-mail sai do calendário ligado (iCloud ou Google) e entra direto no
 * calendário da pessoa; as respostas aparecem aqui.
 */
export function GuestsBlock({ ev }: { ev: EventRow }) {
  const { house } = useSession();
  const { toast } = useOverlays();
  const [list, setList] = useState<Guest[] | null>(null);
  const [form, setForm] = useState(false);
  const [picks, setPicks] = useState<Pick[]>([]);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState<'link' | 'send' | null>(null);
  const [err, setErr] = useState('');
  const [how, setHow] = useState(false);
  const load = async () => { const { data } = await supabase.from('event_guests').select('id, name, email, via, status').eq('event_id', ev.id).order('created_at'); setList((data ?? []) as Guest[]); };
  useEffect(() => {
    void load();
    const ch = supabase.channel(`guests-${ev.id}-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'nikki', table: 'event_guests', filter: `event_id=eq.${ev.id}` }, () => void load()).subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [ev.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const call = async (body: Record<string, unknown>) => {
    const { data, error } = await supabase.functions.invoke('event-invite', { body: { household: house!.id, event_id: ev.id, ...body } });
    const r = (data ?? {}) as { url?: string; error?: string; sent?: number };
    if (error && !r.error) r.error = 'Sem ligação. Tenta outra vez.';
    return r;
  };
  async function share() {
    setBusy('link');
    const r = await call({ action: 'link' });
    setBusy(null);
    if (!r.url) return toast(r.error ?? 'Não deu para criar o link.');
    const text = `${ev.title} · ${whenLabel(ev)}`;
    try { if (navigator.share) { await navigator.share({ title: ev.title, text, url: r.url }); return; } } catch { return; /* cancelado */ }
    try { await navigator.clipboard.writeText(`${text}\n${r.url}`); toast('Link copiado. Cola-o no WhatsApp ou numa mensagem.', { ok: true }); } catch { toast(r.url); }
  }
  async function fromContacts() {
    const c = (navigator as ContactsNav).contacts;
    if (!c?.select) { setHow(true); return; }
    try {
      const got = await c.select(['name', 'email'], { multiple: true });
      const add = got.map((x) => ({ name: x.name?.[0] ?? '', email: bestEmail(x.email) ?? '' })).filter((x) => x.email); // o do iCloud primeiro
      if (!add.length) return toast('Esses contactos não têm e-mail.');
      setPicks((p) => [...p, ...add.filter((a) => !p.some((x) => x.email.toLowerCase() === a.email.toLowerCase()))]);
    } catch { /* cancelado */ }
  }
  function addOne(e?: FormEvent) {
    e?.preventDefault(); setErr('');
    if (!validEmail(email)) return setErr('Esse e-mail não parece certo.');
    if (!picks.some((x) => x.email.toLowerCase() === email.trim().toLowerCase())) setPicks((p) => [...p, { name: name.trim(), email: email.trim() }]);
    setName(''); setEmail('');
  }
  async function send() {
    setErr('');
    const all = [...picks, ...(validEmail(email) ? [{ name: name.trim(), email: email.trim() }] : [])];
    if (!all.length) return setErr('Junta pelo menos um e-mail.');
    setBusy('send');
    const r = await call({ action: 'email', guests: all });
    setBusy(null);
    if (r.error) return setErr(r.error);
    setPicks([]); setName(''); setEmail(''); setForm(false); void load();
    toast(r.sent === 1 ? 'Convite enviado. Entra direto no calendário da pessoa.' : `${r.sent} convites enviados. Entram direto no calendário de cada um.`, { ok: true });
  }
  async function remove(g: Guest) {
    setList((l) => l?.filter((x) => x.id !== g.id) ?? null);
    const r = await call({ action: 'remove', guest: g.id });
    if (r.error) { toast(r.error); void load(); return; }
    toast(g.via === 'email' ? `${g.name} saiu dos convidados e recebe o cancelamento no calendário.` : `${g.name} saiu dos convidados.`);
  }
  const n = (s: GuestStatus) => list?.filter((g) => g.status === s).length ?? 0;
  const summary = [n('yes') && `${n('yes')} ${n('yes') === 1 ? 'vai' : 'vão'}`, n('maybe') && `${n('maybe')} talvez`, n('no') && `${n('no')} não ${n('no') === 1 ? 'vai' : 'vão'}`, n('pending') && `${n('pending')} sem resposta`].filter(Boolean).join(' · ');
  const canPick = typeof (navigator as ContactsNav).contacts?.select === 'function';
  const iphone = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return (
    <section className="stack guests" aria-label="Convidados">
      <div className="guests-head"><p className="l">Convidados</p>{summary && <span className="s">{summary}</span>}</div>
      {list?.length ? <ul className="guests-list">{list.map((g) => (
        <li key={g.id} className={`g-${g.status}`}>
          <span className="st2"><span>{g.name}</span><span className="s">{STATUS_LABEL[g.status]}{g.via === 'email' && g.email ? ` · ${g.email}` : ' · pelo link'}</span></span>
          <button type="button" className="tb quiet press" aria-label={`Tirar ${g.name}`} onClick={() => remove(g)}><Icon n="close" s={16} /></button>
        </li>
      ))}</ul> : list && <p className="s">Ninguém de fora, por enquanto. Partilha o link ou convida por e-mail: quem recebe diz se vai e junta-o ao calendário.</p>}
      {/* Como no iPhone: escolhes o contacto e o convite entra no calendário da pessoa (responde lá; mudanças seguem sozinhas). */}
      {!form && <button type="button" className="btn wide press" onClick={() => setForm(true)}>Convidar contactos <Icon n="people" s={18} /></button>}
      <button type="button" className="btn quiet wide press" disabled={busy === 'link'} onClick={share}>{busy === 'link' ? 'A abrir…' : 'Partilhar link (WhatsApp, SMS)'} <Icon n="link" s={18} /></button>
      {form && (
        <form className="form" onSubmit={addOne} autoComplete="on">
          <p className="s">Como no iPhone: o convite sai do teu calendário e entra no da pessoa, que responde lá (vai, talvez, não vai). Se mudares a hora, muda lá também.</p>
          <button type="button" className="btn quiet wide press" onClick={fromContacts}>Escolher dos contactos <Icon n="people" s={18} /></button>
          {how && !canPick && (iphone
            ? <p className="s guests-how">O iPhone só deixa abrir os contactos numa página web com uma opção ligada: <b>Definições → Apps → Safari → Avançado → Feature Flags</b> → liga <b>«Contact Picker API»</b>. Depois fecha e volta a abrir a NIKKI. Até lá, toca no campo do nome e em «Preenchimento automático» → «Contactos».</p>
            : <p className="s guests-how">Este navegador não deixa abrir os contactos. No Android, abre a NIKKI no Chrome.</p>)}
          {picks.length > 0 && <ul className="guests-picks">{picks.map((x) => <li key={x.email}><span>{x.name || x.email}{isApple(x.email) && <em className="guests-icloud"> iCloud</em>}</span><button type="button" className="tb quiet press" aria-label={`Tirar ${x.email}`} onClick={() => setPicks((p) => p.filter((y) => y !== x))}><Icon n="close" s={14} /></button></li>)}</ul>}
          <div className="two">
            <label>Nome<input name="name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={60} placeholder="ex.: Carlos" /></label>
            <label>E-mail<input name="email" type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder="nome@gmail.com" /></label>
          </div>
          {email && isApple(email) && <p className="s">Conta iCloud: o convite entra direto no Calendário.</p>}
          <button type="submit" className="back press">+ Juntar outro</button>
          {err && <p className="err">{err}</p>}
          <button type="button" className="btn wide press" disabled={busy === 'send'} onClick={send}>{busy === 'send' ? <span className="shimmer">A enviar…</span> : `Enviar ${picks.length + (validEmail(email) ? 1 : 0) > 1 ? `${picks.length + (validEmail(email) ? 1 : 0)} convites` : 'convite'}`} <Icon n="check" s={18} /></button>
        </form>
      )}
    </section>
  );
}
