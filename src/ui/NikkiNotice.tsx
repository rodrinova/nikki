import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Face } from '@/brand/Face';
import { DEMO, supabase } from '@/lib/supabase';
import { useSession } from '@/data/session';

interface Notice { id: string; title: string | null; messages: { role: string; text: string }[] }

/**
 * Uma mensagem da Nikki que aparece ao abrir a app (e ao voltar a ela), até a pessoa a ler: uma conversa da Nikki
 * marcada com notice_at e ainda sem seen_at. Não depende das notificações estarem ligadas. Só a própria pessoa a vê.
 */
export function NikkiNotice() {
  const { me, house } = useSession();
  const nav = useNavigate();
  const [n, setN] = useState<Notice | null>(null);
  useEffect(() => {
    if (DEMO || !me || !house) return;
    let live = true;
    const look = () => {
      if (document.visibilityState !== 'visible') return;
      supabase.from('nikki_chats').select('id, title, messages').eq('household_id', house.id).eq('profile_id', me.id)
        .not('notice_at', 'is', null).is('seen_at', null).order('notice_at').limit(1).maybeSingle()
        .then(({ data }) => { if (live && data) setN(data as Notice); });
    };
    look();
    document.addEventListener('visibilitychange', look);
    return () => { live = false; document.removeEventListener('visibilitychange', look); };
  }, [me, house]);
  if (!n) return null;
  const text = [...n.messages].reverse().find((m) => m.role === 'assistant')?.text ?? '';
  const seen = () => { void supabase.rpc('nikki_seen', { c: n.id }); setN(null); };
  return createPortal(
    <div className="nk-notice" role="dialog" aria-modal="true" aria-label={n.title ?? 'Mensagem da Nikki'}>
      <div className="nk-notice-card">
        <div className="nk-notice-top"><Face h={26} label="Nikki" /><span className="s">{n.title ?? 'A Nikki'}</span></div>
        <p className="nk-notice-text">{text}</p>
        <div className="nk-notice-act">
          <button type="button" className="btn wide press" onClick={seen}>Percebi</button>
          <button type="button" className="btn quiet wide press" onClick={() => { const id = n.id; seen(); nav(`/nikki?c=${id}`); }}>Responder à Nikki</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
