import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { useSession } from '@/data/session';
import { useOverlays } from '@/ui/overlays';
import { Icon } from '@/ui/Icon';
import { Face } from '@/brand/Face';
import { store } from '@/lib/store';
import { Top } from './Home';
import { useListen } from './QuickAdd';

// A Nikki: falar ou escrever, ela lê o que podes ver na app, faz as contas e responde (em voz, com a voz do aparelho).
// Para gravar, mostra o plano e espera pelo Sim. As conversas ficam 10 dias e só tu as vês.

type Turn = { role: 'user' | 'assistant'; text: string; at: string; plan?: { id: string; summary: string[] } };
type Chat = { id: string; title: string | null; messages: Turn[]; busy: boolean; updated_at: string };
const VOICE_KEY = 'nikki_voz';
const FN = 'nikki';

/** A voz do aparelho em português de Portugal (no iPhone, a Joana ou a Catarina). */
function speak(text: string) {
  const s = globalThis.speechSynthesis;
  if (!s || !text) return;
  s.cancel();
  const u = new SpeechSynthesisUtterance(text.replace(/[«»]/g, ''));
  const vs = s.getVoices();
  const pt = vs.filter((v) => v.lang === 'pt-PT' || v.lang === 'pt_PT');
  u.voice = pt.find((v) => /premium|enhanced|melhorad/i.test(v.name)) ?? pt.find((v) => /joana|catarina/i.test(v.name)) ?? pt[0] ?? null;
  u.lang = 'pt-PT'; u.rate = 1.02; u.pitch = 1.06;
  s.speak(u);
}

export function NikkiScreen() {
  const { house } = useSession();
  const { open, toast } = useOverlays();
  const [qs, setQs] = useSearchParams();
  const nav = useNavigate();
  const [chat, setChat] = useState<Chat | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [voice, setVoice] = useState(() => store.get(VOICE_KEY) !== '0');
  const end = useRef<HTMLDivElement>(null);
  const said = useRef('');
  const mic = useListen(setText);
  const id = qs.get('c');

  // Abrir uma conversa (pelo link da Siri ou pela lista) e seguir as respostas que chegam depois.
  useEffect(() => {
    if (!id) { setChat(null); return; }
    let live = true;
    const load = () => supabase.from('nikki_chats').select('id, title, messages, busy, updated_at').eq('id', id).maybeSingle().then(({ data }) => { if (live && data) setChat(data as Chat); });
    load();
    const ch = supabase.channel(`nikki-${id}-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'nikki', table: 'nikki_chats', filter: `id=eq.${id}` }, (p) => setChat(p.new as Chat)).subscribe();
    const t = setInterval(load, 4000);
    return () => { live = false; clearInterval(t); supabase.removeChannel(ch); };
  }, [id]);
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [chat?.messages.length, busy]);
  // A última resposta, dita uma vez.
  useEffect(() => {
    const last = chat?.messages[chat.messages.length - 1];
    const key = `${chat!.messages.length}:${last?.text}`;
    if (!last || last.role !== 'assistant' || said.current === key) return;
    if (said.current && voice) speak(last.text);
    said.current = key;
  }, [chat, voice]);

  async function send(e?: FormEvent) {
    e?.preventDefault();
    const t = text.trim();
    if (!t || busy) return;
    mic?.on && mic.toggle();
    setBusy(true); setText('');
    const mine: Turn = { role: 'user', text: t, at: new Date().toISOString() };
    setChat((c) => (c ? { ...c, messages: [...c.messages, mine] } : { id: '', title: t, messages: [mine], busy: true, updated_at: mine.at }));
    if (!said.current) said.current = 'pronta';
    const { data, error } = await supabase.functions.invoke(FN, { body: { texto: t, conversa: id ?? undefined, casa: house?.id } });
    setBusy(false);
    if (error || !data?.conversa) { toast(data?.fala ?? data?.error ?? 'A Nikki não respondeu. Tenta outra vez.'); return; }
    if (data.conversa !== id) setQs({ c: data.conversa }, { replace: true });
    const reply: Turn = { role: 'assistant', text: data.resposta, at: new Date().toISOString(), plan: data.plano ?? undefined };
    setChat((c) => ({ id: data.conversa, title: c?.title ?? t, messages: [...(c?.messages ?? [mine]).filter((m) => m !== mine), mine, reply], busy: false, updated_at: reply.at }));
  }
  async function decide(plan: string, yes: boolean) {
    setBusy(true);
    const { data, error } = await supabase.functions.invoke(FN, { body: { confirmar: plan, sim: yes, casa: house?.id } });
    setBusy(false);
    const msg = data?.fala ?? (error ? 'Não deu para confirmar. Tenta outra vez.' : '');
    if (msg) { toast(msg, data?.estado === 'done' ? { ok: true } : undefined); if (voice) speak(msg); }
    setChat((c) => (c ? { ...c, messages: [...c.messages.map((m) => (m.plan?.id === plan ? { ...m, plan: { ...m.plan, done: true } as Turn['plan'] } : m)), { role: 'assistant', text: msg, at: new Date().toISOString() }] } : c));
  }
  const toggleVoice = () => { const v = !voice; setVoice(v); store.set(VOICE_KEY, v ? '1' : '0'); if (!v) globalThis.speechSynthesis?.cancel(); };
  const thinking = busy || chat?.busy;
  const msgs = chat?.messages ?? [];

  return (
    <>
      <Top title="Nikki" right={<span style={{ display: 'flex', gap: 6 }}>
        <button type="button" className="tb press" aria-pressed={voice} onClick={toggleVoice} aria-label={voice ? 'Desligar a voz' : 'Ligar a voz'}>{voice ? 'Voz' : 'Sem voz'}</button>
        <button type="button" className="tb press" onClick={() => open(<Chats pick={(c) => nav(`/nikki?c=${c}`)} />)}>Conversas</button>
      </span>} />
      <div className="nikki-talk" aria-live="polite">
        {!msgs.length && (
          <div className="nikki-hello">
            <Face h={72} />
            <p className="l">Olá. Pergunta-me o que quiseres sobre a casa.</p>
            <p className="s">«Quanto gastámos em restaurantes este mês?» · «Põe sacos do lixo na lista» · «Abasteci o Paceman: 70 €, 40 litros, 116 900 km»</p>
          </div>
        )}
        {msgs.map((m, j) => (
          <div key={j} className={`nikki-msg ${m.role === 'user' ? 'me' : 'her'}`}>
            <p>{m.text}</p>
            {m.plan && !(m.plan as { done?: boolean }).done && j === msgs.length - 1 && (
              <div className="nikki-plan">
                <ul>{m.plan.summary.map((s, k) => <li key={k}>{s}</li>)}</ul>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="btn accent press" disabled={busy} onClick={() => decide(m.plan!.id, true)}>Sim, grava</button>
                  <button type="button" className="tb press" disabled={busy} onClick={() => decide(m.plan!.id, false)}>Não</button>
                </div>
              </div>
            )}
          </div>
        ))}
        {thinking && <div className="nikki-msg her think" role="status"><Face h={18} mode="busy" label="A Nikki está a pensar" /><span className="shimmer s" aria-hidden="true">a pensar…</span></div>}
        <div ref={end} />
      </div>
      <form className="say nikki-in" onSubmit={send} autoComplete="off">
        <div className={`say-in${mic?.on ? ' listening' : ''}`}>
          <input className="field" value={text} onChange={(e) => setText(e.target.value)} placeholder="Escreve ou diz…" aria-label="Fala com a Nikki" enterKeyHint="send" />
          {mic && <button type="button" className={`say-mic press${mic.on ? ' on' : ''}`} aria-pressed={mic.on} aria-label={mic.on ? 'Parar de ouvir' : 'Dizer'} onClick={() => mic.toggle()}><Icon n="mic" s={20} /></button>}
        </div>
        {text.trim() && <button className="btn accent wide press" disabled={busy}>Perguntar <Icon n="arrow" s={18} /></button>}
      </form>
      {!msgs.length && <button type="button" className="btn quiet wide press" onClick={() => open(<SiriSetup />)}>Nikki na Siri <Icon n="arrow" s={18} /></button>}
    </>
  );
}

/** As conversas dos últimos 10 dias (só as tuas). */
function Chats({ pick }: { pick: (id: string) => void }) {
  const { close } = useOverlays();
  const [rows, setRows] = useState<{ id: string; title: string | null; updated_at: string }[] | null>(null);
  useEffect(() => { supabase.from('nikki_chats').select('id, title, updated_at').order('updated_at', { ascending: false }).limit(40).then(({ data }) => setRows(data ?? [])); }, []);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <p className="l">Conversas</p>
      <p className="s">Ficam 10 dias. Só tu as vês.</p>
      <div className="tile card rows">
        <button type="button" className="press" onClick={() => { close(); pick(''); }}><span className="k">Conversa nova</span><span className="v"><Icon n="plus" s={16} /></span></button>
        {(rows ?? []).filter((r) => r.title).map((r) => (
          <button key={r.id} type="button" className="press" onClick={() => { close(); pick(r.id); }}>
            <span className="k">{r.title}<span className="s" style={{ display: 'block' }}>{new Date(r.updated_at).toLocaleString('pt-PT', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span></span><span className="v"><Icon n="arrow" s={16} /></span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** A ligação secreta da Siri e o Atalho, passo a passo. */
export function SiriSetup() {
  const { house } = useSession();
  const { toast } = useOverlays();
  const [on, setOn] = useState<boolean | null>(null);
  const [link, setLink] = useState('');
  useEffect(() => { if (house) supabase.rpc('nikki_link_on', { h: house.id }).then(({ data }) => setOn(!!data)); }, [house]);
  const base = `${import.meta.env.VITE_SUPABASE_URL ?? 'https://imbflvhufvvjcfetljsd.supabase.co'}/functions/v1/${FN}`;
  async function make() {
    const { data, error } = await supabase.rpc('nikki_link', { h: house!.id });
    if (error) return toast(error.message);
    setLink(`${base}?t=${data}`); setOn(true);
  }
  async function off() { await supabase.rpc('nikki_link_off', { h: house!.id }); setLink(''); setOn(false); toast('A Siri deixou de chegar à Nikki.', { ok: true }); }
  async function copy() { try { await navigator.clipboard.writeText(link); toast('Ligação copiada.', { ok: true }); } catch { toast('Não deu para copiar: seleciona e copia à mão.'); } }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <p className="l">Nikki na Siri</p>
      <p className="s">Dizes «Ei Siri, Nikki», falas, e ela responde em voz. Para gravar, lê o plano e pergunta Sim ou Não.</p>
      {link ? <>
        <p className="s">A tua ligação (só aparece agora; guarda-a no Atalho). Quem a tiver fala com a Nikki por ti.</p>
        <code style={{ userSelect: 'all', wordBreak: 'break-all', fontSize: 12 }}>{link}</code>
        <button type="button" className="btn accent wide press" onClick={copy}>Copiar a ligação</button>
      </> : <button type="button" className="btn accent wide press" onClick={make}>{on ? 'Criar uma ligação nova (a antiga deixa de dar)' : 'Criar a minha ligação'}</button>}
      <ol className="siri-steps">
        <li>Abre a app <b>Atalhos</b> → <b>+</b> → dá-lhe o nome <b>Nikki</b>.</li>
        <li>Junta <b>Ditar texto</b> (idioma: Português de Portugal).</li>
        <li>Junta <b>Obter conteúdo do URL</b>: cola a ligação; Método <b>POST</b>; Corpo do pedido <b>JSON</b>; campo <b>texto</b> = <i>Texto ditado</i>.</li>
        <li>Junta <b>Obter valor do dicionário</b> com a chave <b>fala</b> e depois <b>Falar</b> com esse valor.</li>
        <li>Junta outro <b>Obter valor do dicionário</b> com a chave <b>plano</b> (do conteúdo do URL) e um <b>Se</b> «tem qualquer valor»:
          lá dentro, <b>Escolher do menu</b> «Confirmo?» com <b>Sim</b> e <b>Não</b>. Em <b>Sim</b>: <b>Obter conteúdo do URL</b> com a mesma ligação, POST, JSON com
          <b> confirmar</b> = <i>valor do dicionário (plano)</i> e <b>sim</b> = <i>Verdadeiro</i> (Booleano); depois <b>Obter valor do dicionário</b> «fala» e <b>Falar</b>.</li>
        <li>No fim, <b>Obter valor do dicionário</b> com a chave <b>abrir</b> e um <b>Se</b> «tem qualquer valor» → <b>Abrir URL</b> (para as perguntas longas, que seguem na app).</li>
        <li>Pronto: «Ei Siri, Nikki».</li>
      </ol>
      {on && <button type="button" className="btn quiet wide press" onClick={off}>Desligar a Siri</button>}
    </div>
  );
}
