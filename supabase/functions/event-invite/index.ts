// Convidar pessoas de fora da casa para um evento.
// Público (a página /c/<link>, sem conta):
//   POST {action:'peek', t, g?, k?}            → o evento (título, quando, sítio, quem convida, quantos vão) e a minha resposta
//   POST {action:'rsvp', t, name, status, g?, k?} → guarda a resposta (yes/maybe/no); devolve {g, k} para a mudar depois
//   GET  ?t=<link>                                → o evento em .ics: no iPhone fica subscrito (atualiza sozinho); &dl=1 descarrega
// Da casa (com a sessão):
//   POST {action:'link', household, event_id}           → o link do evento (cria-o da primeira vez)
//   POST {action:'email', household, event_id, guests:[{name,email}]} → convida por e-mail: o iCloud (ou o Google) de
//        quem convida envia o convite, que entra direto no calendário da pessoa; as respostas voltam para a NIKKI
//   POST {action:'remove', household, guest}              → tira um convidado (por e-mail, o calendário dele recebe o cancelamento)
// Publicar juntando num só ficheiro (como a push), sem verificação de JWT (a página do link não tem sessão).

import { APP, COLS, LINK_COLS, admin, caller, cors, json, syncHousehold, type Link } from '../_shared/calendars.ts';
import { buildIcs } from '../../../src/lib/ical.ts';
import { inviteText, newToken, normEmail, validEmail, type GuestStatus } from '../../../src/lib/invite.ts';

const STATUSES: GuestStatus[] = ['yes', 'maybe', 'no'];
const first = (n: string | null | undefined) => (n ?? '').trim().split(/\s+/)[0] || '';

async function byToken(t: unknown) {
  if (typeof t !== 'string' || !/^[A-Za-z0-9]{16,40}$/.test(t)) return null;
  const { data } = await admin.from('events').select(COLS).eq('invite_token', t).maybeSingle();
  return data as (Record<string, unknown> & { id: string; household_id: string; title: string; starts_at: string; ends_at: string | null; all_day: boolean; location: string | null; created_by: string; invite_by: string | null; invite_token: string }) | null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const url = new URL(req.url);

  // O .ics do evento (subscrição no iPhone, ou descarregar). Se o evento já não existir, um calendário vazio (sai de lá).
  if (req.method === 'GET') {
    const ev = await byToken(url.searchParams.get('t'));
    const link = ev ? `${APP}/c/${ev.invite_token}` : '';
    const ics = buildIcs(ev?.title ?? 'NIKKI', ev ? [{ ...(ev as never), description: inviteText(link) }] : []);
    const dl = url.searchParams.get('dl') === '1';
    return new Response(ics, { headers: { ...cors, 'content-type': 'text/calendar; charset=utf-8', ...(dl ? { 'content-disposition': 'attachment; filename="evento.ics"' } : {}) } });
  }

  const b = await req.json().catch(() => ({})) as Record<string, unknown>;

  if (b.action === 'peek' || b.action === 'rsvp') {
    const ev = await byToken(b.t);
    if (!ev) return json({ gone: true });
    const host = ev.invite_by ?? ev.created_by;
    const { data: who } = await admin.from('profiles').select('name').eq('id', host).maybeSingle();
    let me: { id: string; name: string; status: GuestStatus } | null = null;
    if (typeof b.g === 'string' && typeof b.k === 'string') {
      const { data } = await admin.from('event_guests').select('id, name, status').eq('id', b.g).eq('event_id', ev.id).eq('secret', b.k).maybeSingle();
      me = data as typeof me;
    }
    let key = typeof b.k === 'string' ? b.k : null;
    if (b.action === 'rsvp') {
      const status = b.status as GuestStatus, name = String(b.name ?? '').trim().slice(0, 60);
      if (!STATUSES.includes(status)) return json({ error: 'Resposta inválida.' }, 400);
      if (me) {
        await admin.from('event_guests').update({ status, responded_at: new Date().toISOString(), ...(name ? { name } : {}) }).eq('id', me.id);
        me = { ...me, status, name: name || me.name };
      } else {
        if (!name) return json({ error: 'Como te chamas?' }, 400);
        const { count } = await admin.from('event_guests').select('id', { count: 'exact', head: true }).eq('event_id', ev.id);
        if ((count ?? 0) >= 300) return json({ error: 'Este evento já tem respostas demais.' }, 400);
        const { data, error } = await admin.from('event_guests').insert({ household_id: ev.household_id, event_id: ev.id, name, status, via: 'link', responded_at: new Date().toISOString() }).select('id, name, status, secret').single();
        if (error || !data) return json({ error: 'Não deu para guardar. Tenta outra vez.' }, 500);
        me = { id: data.id, name: data.name, status: data.status };
        key = data.secret as string;
      }
    }
    const { count: going } = await admin.from('event_guests').select('id', { count: 'exact', head: true }).eq('event_id', ev.id).eq('status', 'yes');
    return json({
      event: { title: ev.title, starts_at: ev.starts_at, ends_at: ev.ends_at, all_day: ev.all_day, location: ev.location },
      host: first(who?.name as string | undefined), going: going ?? 0,
      me: me ? { name: me.name, status: me.status } : null, g: me?.id ?? null, k: me ? key : null,
    });
  }

  // Daqui para baixo: só quem é da casa.
  const household = typeof b.household === 'string' ? b.household : '';
  const uid = household ? await caller(req, household) : null;
  if (!uid) return json({ error: 'Sem acesso.' }, 401);
  const { data: role } = await admin.from('memberships').select('role').eq('household_id', household).eq('profile_id', uid).maybeSingle();
  if (role?.role === 'staff') return json({ error: 'Sem acesso.' }, 403);

  if (b.action === 'remove') {
    const { data: g } = await admin.from('event_guests').select('id, event_id, via').eq('id', b.guest).eq('household_id', household).maybeSingle();
    if (!g) return json({ ok: true });
    await admin.from('event_guests').delete().eq('id', g.id);
    if (g.via === 'email') await syncHousehold(household, g.event_id);
    return json({ ok: true });
  }

  const { data: ev } = await admin.from('events').select(COLS).eq('id', b.event_id).eq('household_id', household).maybeSingle();
  // Um evento «só para mim» de outra pessoa não se partilha.
  if (!ev || (ev.private && ev.owner_id !== uid && ev.created_by !== uid)) return json({ error: 'Evento não encontrado.' }, 404);
  let token = ev.invite_token as string | null;
  if (!token) { token = newToken(); await admin.from('events').update({ invite_token: token }).eq('id', ev.id); }
  const link = `${APP}/c/${token}`;

  if (b.action === 'link') return json({ url: link });

  if (b.action === 'email') {
    const list = (Array.isArray(b.guests) ? b.guests : []).slice(0, 30)
      .map((g: { name?: unknown; email?: unknown }) => ({ name: String(g?.name ?? '').trim().slice(0, 60), email: normEmail(String(g?.email ?? '')) }))
      .filter((g) => validEmail(g.email));
    if (!list.length) return json({ error: 'Põe um e-mail válido.' }, 400);
    // Os convites saem do calendário de quem convidou primeiro; da primeira vez, de quem convida agora.
    const from = (ev.invite_by as string | null) ?? uid;
    const { data: links } = await admin.from('calendar_links').select(LINK_COLS).eq('household_id', household).eq('profile_id', from);
    const l = (links ?? [])[0] as Link | undefined;
    if (!l) return json({ error: from === uid ? 'Para enviar convites por e-mail, liga primeiro o teu calendário (Agenda → No calendário do telemóvel): os convites saem da tua conta iCloud ou Google.' : 'Os convites deste evento saem do calendário de quem convidou primeiro, que está desligado.' }, 400);
    if (!ev.invite_by) await admin.from('events').update({ invite_by: from }).eq('id', ev.id);
    for (const g of list) {
      await admin.from('event_guests').upsert({ household_id: household, event_id: ev.id, name: g.name || g.email.split('@')[0], email: g.email, via: 'email', invited_by: uid }, { onConflict: 'event_id,email', ignoreDuplicates: true });
    }
    await syncHousehold(household, ev.id as string, l.id);
    const { data: after } = await admin.from('calendar_links').select('status, last_error').eq('id', l.id).single();
    if (after?.status === 'error') return json({ error: `O calendário não aceitou o convite (${after.last_error ?? 'erro'}).` }, 502);
    return json({ ok: true, sent: list.length, url: link, provider: l.provider });
  }

  return json({ error: 'Pedido desconhecido.' }, 400);
});
