import { useEffect, useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { supabase, url as base } from '@/lib/supabase';
import { store } from '@/lib/store';
import { mapsLinks } from '@/lib/agenda';
import { googleTemplate, inviteText, whenLabel, type GuestStatus, type PublicEvent } from '@/lib/invite';
import { Face } from '@/brand/Face';
import { Icon } from '@/ui/Icon';
import { Loading } from '@/ui/lazy';

interface Peek { gone?: boolean; event?: PublicEvent; host?: string; going?: number; me?: { name: string; status: GuestStatus } | null; g?: string | null; k?: string | null; error?: string }

const KEY = (t: string) => `nikki_guest_${t}`;
const ios = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const android = () => /android/i.test(navigator.userAgent);

/**
 * A página do convite (/c/<link>), para quem não usa a NIKKI: o evento, um botão que junta ao calendário e confirma
 * («vou»), e um «Não vou» discreto. Quem foi convidado por e-mail responde no próprio Calendário.
 * No iPhone fica subscrito (se a hora mudar, muda lá sozinho); no Android abre o Google Calendar.
 */
export function GuestInvitePage() {
  const { token = '' } = useParams();
  const [p, setP] = useState<Peek | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState<GuestStatus | null>(null);
  const [err, setErr] = useState('');
  const mine = (): { g: string; k: string } | null => { try { return JSON.parse(store.get(KEY(token)) ?? 'null'); } catch { return null; } };
  const call = async (body: Record<string, unknown>) => {
    const { data, error } = await supabase.functions.invoke('event-invite', { body: { t: token, ...(mine() ?? {}), ...body } });
    const r = (data ?? {}) as Peek;
    if (error && !r.error) r.error = 'Sem ligação. Tenta outra vez.';
    return r;
  };
  useEffect(() => { void call({ action: 'peek' }).then((r) => { setP(r); if (r.me) setName(r.me.name); }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function answer(status: GuestStatus): Promise<boolean> {
    setErr('');
    if (!p?.me && !name.trim()) { setErr('Como te chamas? Assim quem convida sabe quem vem.'); return false; }
    setBusy(status);
    const r = await call({ action: 'rsvp', status, name: name.trim() });
    setBusy(null);
    if (r.error) { setErr(r.error); return false; }
    if (r.g && r.k) store.set(KEY(token), JSON.stringify({ g: r.g, k: r.k }));
    setP(r);
    return true;
  }
  if (!p) return <Loading page label="A abrir o convite" />;
  if (p.gone || !p.event) return (
    <div className="hkl"><span className="hkl-face"><Face h={44} mode="alive" /></span>
      <p className="l">Este convite já não existe.</p><p className="s">O evento foi apagado ou o link mudou. Pede um novo a quem te convidou.</p></div>
  );
  const ev = p.event, page = `${location.origin}${location.pathname}`;
  const feed = `${base}/functions/v1/event-invite?t=${token}`;
  const gcal = googleTemplate(ev, inviteText(page));
  const answered = p.me && p.me.status !== 'pending';
  // O botão principal: junta ao calendário deste telemóvel e, ao mesmo tempo, confirma («vou»).
  const target = android() ? gcal : feed.replace(/^https:/, 'webcal:');
  const addLabel = android() ? 'Adicionar ao Google Calendar' : 'Adicionar ao calendário';
  async function add(e?: FormEvent) {
    e?.preventDefault();
    if (p?.me?.status !== 'yes') { const ok = await answer('yes'); if (!ok) return; }
    location.href = target; // depois de um await, um window.open seria bloqueado
  }
  return (
    <div className="hkl gi">
      <span className="hkl-face"><Face h={44} mode={answered && p.me!.status === 'yes' ? 'wink' : 'alive'} /></span>
      <p className="s">{p.host ? `${p.host} convida-te` : 'Tens um convite'}</p>
      <h1 className="l gi-title">{ev.title}</h1>
      <p className="gi-when"><Icon n="cal" s={18} /> {whenLabel(ev)}</p>
      {ev.location && <a className="gi-place press" href={mapsLinks(ev.location).google} target="_blank" rel="noreferrer">{ev.location.split('\n').map((l, i) => <span key={i}>{l}</span>)}<Icon n="arrow" s={18} /></a>}
      {answered && p.me!.status === 'yes' ? (
        <div className="gi-done">
          <p className="l">Combinado, {p.me!.name}. Até lá!</p>
          <p className="s">{android() ? 'Ficou no Google Calendar.' : 'Ficou no teu calendário. Se a hora mudar, muda lá sozinha.'}</p>
          <button type="button" className="back press" onClick={() => void add()}>Adicionar outra vez</button>
          <button type="button" className="back press gi-no" disabled={!!busy} onClick={() => void answer('no')}>Afinal não vou</button>
        </div>
      ) : answered && p.me!.status === 'no' ? (
        <div className="gi-done">
          <p className="l">Fica para a próxima, {p.me!.name}.</p>
          <button type="button" className="btn wide press" onClick={() => void add()}>Afinal vou: {addLabel.charAt(0).toLowerCase() + addLabel.slice(1)} <Icon n="cal" s={18} /></button>
        </div>
      ) : (
        <form className="form" onSubmit={add}>
          {!p.me && <label>O teu nome<input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="name" placeholder="ex.: Ana Silva" /></label>}
          <button type="submit" className="btn wide press" disabled={!!busy}>{busy === 'yes' ? <span className="shimmer">A juntar…</span> : addLabel} <Icon n="cal" s={18} /></button>
          {!ios() && !android() && <a className="back press" href={`${feed}&dl=1`} onClick={() => void answer('yes')}>Descarregar (.ics)</a>}
          <button type="button" className="back press gi-no" disabled={!!busy} onClick={() => void answer('no')}>{busy === 'no' ? 'A guardar…' : 'Não vou'}</button>
          {err && <p className="err">{err}</p>}
        </form>
      )}
      {(p.going ?? 0) > 0 && <p className="s">{p.going === 1 ? 'Vai 1 pessoa' : `Vão ${p.going} pessoas`}{answered && p.me!.status === 'yes' ? ', contigo.' : '.'}</p>}
      <p className="s gi-foot">Feito com a NIKKI · não precisas de conta.</p>
    </div>
  );
}
