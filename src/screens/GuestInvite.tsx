import { useEffect, useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { supabase, url as base } from '@/lib/supabase';
import { store } from '@/lib/store';
import { mapsLinks } from '@/lib/agenda';
import { googleTemplate, inviteText, STATUS_LABEL, whenLabel, type GuestStatus, type PublicEvent } from '@/lib/invite';
import { Face } from '@/brand/Face';
import { Icon } from '@/ui/Icon';
import { Loading } from '@/ui/lazy';

interface Peek { gone?: boolean; event?: PublicEvent; host?: string; going?: number; me?: { name: string; status: GuestStatus } | null; g?: string | null; k?: string | null; error?: string }

const KEY = (t: string) => `nikki_guest_${t}`;
const ios = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const android = () => /android/i.test(navigator.userAgent);

/**
 * A página do convite (/c/<link>), para quem não usa a NIKKI: o evento, «Vou / Talvez / Não vou» (com o nome) e
 * juntar ao calendário. No iPhone fica subscrito (se a hora mudar, muda lá sozinho); no Android abre o Google Calendar.
 */
export function GuestInvitePage() {
  const { token = '' } = useParams();
  const [p, setP] = useState<Peek | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState<GuestStatus | null>(null);
  const [err, setErr] = useState('');
  const [edit, setEdit] = useState(false);
  const mine = (): { g: string; k: string } | null => { try { return JSON.parse(store.get(KEY(token)) ?? 'null'); } catch { return null; } };
  const call = async (body: Record<string, unknown>) => {
    const { data, error } = await supabase.functions.invoke('event-invite', { body: { t: token, ...(mine() ?? {}), ...body } });
    const r = (data ?? {}) as Peek;
    if (error && !r.error) r.error = 'Sem ligação. Tenta outra vez.';
    return r;
  };
  useEffect(() => { void call({ action: 'peek' }).then((r) => { setP(r); if (r.me) setName(r.me.name); }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function answer(status: GuestStatus, e?: FormEvent) {
    e?.preventDefault(); setErr('');
    if (!p?.me && !name.trim()) return setErr('Como te chamas? Assim quem convida sabe quem vem.');
    setBusy(status);
    const r = await call({ action: 'rsvp', status, name: name.trim() });
    setBusy(null);
    if (r.error) return setErr(r.error);
    if (r.g && r.k) store.set(KEY(token), JSON.stringify({ g: r.g, k: r.k }));
    setP(r); setEdit(false);
  }
  if (!p) return <Loading page label="A abrir o convite" />;
  if (p.gone || !p.event) return (
    <div className="hkl"><span className="hkl-face"><Face h={44} mode="alive" /></span>
      <p className="l">Este convite já não existe.</p><p className="s">O evento foi apagado ou o link mudou. Pede um novo a quem te convidou.</p></div>
  );
  const ev = p.event, page = `${location.origin}${location.pathname}`;
  const feed = `${base}/functions/v1/event-invite?t=${token}`;
  const gcal = googleTemplate(ev, inviteText(page));
  const answered = p.me && p.me.status !== 'pending' && !edit;
  const Btn = ({ s, label }: { s: GuestStatus; label: string }) => (
    <button type="submit" className={`btn${s === 'yes' ? '' : ' quiet'} wide press`} disabled={!!busy} onClick={(e) => { e.preventDefault(); void answer(s); }}>
      {busy === s ? <span className="shimmer">A guardar…</span> : label}
    </button>
  );
  return (
    <div className="hkl gi">
      <span className="hkl-face"><Face h={44} mode={answered && p.me!.status === 'yes' ? 'wink' : 'alive'} /></span>
      <p className="s">{p.host ? `${p.host} convida-te` : 'Tens um convite'}</p>
      <h1 className="l gi-title">{ev.title}</h1>
      <p className="gi-when"><Icon n="cal" s={18} /> {whenLabel(ev)}</p>
      {ev.location && <a className="gi-place press" href={mapsLinks(ev.location).google} target="_blank" rel="noreferrer">{ev.location.split('\n').map((l, i) => <span key={i}>{l}</span>)}<Icon n="arrow" s={18} /></a>}
      {answered ? (
        <div className="gi-done">
          <p className="l">{p.me!.status === 'yes' ? `Combinado, ${p.me!.name}. Até lá!` : p.me!.status === 'maybe' ? `Ficou um talvez, ${p.me!.name}.` : `Fica para a próxima, ${p.me!.name}.`}</p>
          <button type="button" className="back press" onClick={() => setEdit(true)}>Mudar a resposta</button>
        </div>
      ) : (
        <form className="form" onSubmit={(e) => answer('yes', e)}>
          {!p.me && <label>O teu nome<input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="name" placeholder="ex.: Ana Silva" /></label>}
          {p.me && <p className="s">Agora: {STATUS_LABEL[p.me.status].toLowerCase()}.</p>}
          <Btn s="yes" label="Vou" />
          <div className="two"><Btn s="maybe" label="Talvez" /><Btn s="no" label="Não vou" /></div>
          {err && <p className="err">{err}</p>}
        </form>
      )}
      {(p.going ?? 0) > 0 && <p className="s">{p.going === 1 ? 'Vai 1 pessoa' : `Vão ${p.going} pessoas`}{answered && p.me!.status === 'yes' ? ', contigo.' : '.'}</p>}
      <div className="gi-cal">
        <p className="s">Juntar ao teu calendário{ios() ? ' (se a hora mudar, muda lá sozinho)' : ''}</p>
        {android() ? <>
          <a className="btn quiet wide press" href={gcal} target="_blank" rel="noreferrer">Google Calendar <Icon n="cal" s={18} /></a>
          <a className="back press" href={`${feed}&dl=1`}>Outro calendário (.ics)</a>
        </> : <>
          <a className="btn quiet wide press" href={feed.replace(/^https:/, 'webcal:')}>{ios() ? 'Calendário do iPhone' : 'Calendário (Apple, Outlook)'} <Icon n="cal" s={18} /></a>
          {!ios() && <a className="btn quiet wide press" href={gcal} target="_blank" rel="noreferrer">Google Calendar <Icon n="cal" s={18} /></a>}
          <a className="back press" href={`${feed}&dl=1`}>Descarregar (.ics)</a>
        </>}
      </div>
      <p className="s gi-foot">Feito com a NIKKI · não precisas de conta.</p>
    </div>
  );
}
