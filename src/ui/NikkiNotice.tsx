import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Face } from '@/brand/Face';
import { DEMO, supabase } from '@/lib/supabase';
import { useSession } from '@/data/session';
import { store } from '@/lib/store';

interface Notice { id: string; title: string | null; messages: { role: string; text: string }[] }

/**
 * Uma mensagem da Nikki que aparece UMA vez, ao abrir a app: uma conversa da Nikki marcada com notice_at e ainda sem
 * seen_at. Fica dada como vista no momento em que aparece (na base e neste aparelho), por isso não volta a aparecer, nem
 * que o pedido à base falhe. Não depende das notificações. Só a própria pessoa a vê.
 */
export function NikkiNotice() {
  const { me, house } = useSession();
  const nav = useNavigate();
  const [n, setN] = useState<Notice | null>(null);
  useEffect(() => {
    if (DEMO || !me || !house) return;
    let live = true;
    const look = () => {
      supabase.from('nikki_chats').select('id, title, messages').eq('household_id', house.id).eq('profile_id', me.id)
        .not('notice_at', 'is', null).is('seen_at', null).order('notice_at').limit(1).maybeSingle()
        .then(({ data }) => {
          if (!live || !data) return;
          const k = `nikki_notice_${data.id}`;
          if (store.get(k)) { supabase.rpc('nikki_seen', { c: data.id }).then(() => undefined, () => undefined); return; }
          // Vista já: aparece esta vez e mais nenhuma.
          store.set(k, '1');
          supabase.rpc('nikki_seen', { c: data.id }).then(() => undefined, () => undefined);
          setN(data as Notice);
        });
    };
    look();
    return () => { live = false; };
  }, [me?.id, house?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!n) return null;
  const text = [...n.messages].reverse().find((m) => m.role === 'assistant')?.text ?? '';
  const seen = () => setN(null);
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
