// Convidar pessoas de fora da casa para um evento: o link (WhatsApp, SMS…) com «Vou / Talvez / Não vou» e
// «Juntar ao calendário», e o convite por e-mail que o iCloud (ou o Google) de quem convida envia e que entra
// direto no calendário da pessoa, com Aceitar/Recusar. Puro: usam-no a app, os testes e a função event-invite.

import { lisbonDay, lisbonLocal } from './ical';

export type GuestStatus = 'pending' | 'yes' | 'maybe' | 'no';
export const STATUS_LABEL: Record<GuestStatus, string> = { pending: 'Sem resposta', yes: 'Vai', maybe: 'Talvez', no: 'Não vai' };

/** Do estado na NIKKI para o PARTSTAT do convite (e de volta). */
export const toPartstat = (s: GuestStatus) => ({ yes: 'ACCEPTED', maybe: 'TENTATIVE', no: 'DECLINED', pending: 'NEEDS-ACTION' })[s];
export function fromPartstat(p: string | undefined | null): GuestStatus {
  switch ((p ?? '').toUpperCase()) {
    case 'ACCEPTED': return 'yes';
    case 'TENTATIVE': return 'maybe';
    case 'DECLINED': return 'no';
    default: return 'pending';
  }
}

/** Um e-mail que dá para usar (sem espaços, com @ e um domínio com ponto). */
export const validEmail = (s: string) => /^[^\s@<>"(),;:]+@[^\s@<>"(),;:]+\.[a-z]{2,}$/i.test(s.trim());
export const normEmail = (s: string) => s.trim().toLowerCase();

/** Um e-mail do iCloud (o Apple ID de quem tem iPhone): o convite entra direto no Calendário, sem passar pelo correio. */
export const isApple = (email: string) => /@(icloud|me|mac)\.com$/i.test(email.trim());
/** De vários e-mails de um contacto, o melhor para o convite: o do iCloud, se houver; senão, o primeiro válido. */
export function bestEmail(list: string[] | undefined | null): string | null {
  const ok = (list ?? []).map((m) => m.trim()).filter(validEmail);
  return ok.find(isApple) ?? ok[0] ?? null;
}

/** Os convidados de um .ics (depois de responderem no calendário deles, o iCloud muda o PARTSTAT). */
export function attendeesOf(ics: string): { email: string; status: GuestStatus }[] {
  const lines = ics.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  const out: { email: string; status: GuestStatus }[] = [];
  for (const l of lines) {
    if (!/^ATTENDEE[;:]/i.test(l)) continue;
    const mail = l.match(/:mailto:([^\s;]+)\s*$/i)?.[1];
    if (!mail) continue;
    const ps = l.match(/;PARTSTAT=([A-Z-]+)/i)?.[1];
    out.push({ email: normEmail(mail), status: fromPartstat(ps) });
  }
  return out;
}

/** O endereço «mailto:» de quem é a conta (calendar-user-address-set): o que for igual ao e-mail da conta, ou o primeiro. */
export function addressFrom(xml: string, account: string): string | null {
  const set = xml.match(/calendar-user-address-set[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?calendar-user-address-set>/i)?.[1] ?? '';
  const mails = [...set.matchAll(/<(?:[\w-]+:)?href[^>]*>\s*mailto:([^<\s]+)\s*</gi)].map((m) => normEmail(m[1]));
  if (!mails.length) return null;
  return mails.find((m) => m === normEmail(account)) ?? mails[0];
}
export const PROPFIND_ADDRESS = '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-user-address-set/></d:prop></d:propfind>';

export interface PublicEvent { title: string; starts_at: string; ends_at: string | null; all_day: boolean; location: string | null }

const nextDay = (d: string) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
const utc = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** «Juntar ao Google Calendar» (Android): abre o Google Calendar com o evento já preenchido. */
export function googleTemplate(e: PublicEvent, details: string): string {
  const dates = e.all_day
    ? `${lisbonDay(e.starts_at).replace(/-/g, '')}/${nextDay(lisbonDay(e.ends_at ?? e.starts_at)).replace(/-/g, '')}`
    : `${utc(e.starts_at)}/${utc(e.ends_at ?? new Date(Date.parse(e.starts_at) + 3_600_000).toISOString())}`;
  const q = new URLSearchParams({ action: 'TEMPLATE', text: e.title, dates, ctz: 'Europe/Lisbon', details });
  if (e.location) q.set('location', e.location.replace(/\n/g, ', '));
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

const WD = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const MO = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
/** «Domingo, 3 de janeiro · 13:00–15:00» (na hora de Lisboa). */
export function whenLabel(e: PublicEvent): string {
  const d = lisbonDay(e.starts_at), x = new Date(`${d}T12:00:00Z`);
  const day = `${WD[x.getUTCDay()][0].toUpperCase()}${WD[x.getUTCDay()].slice(1)}, ${x.getUTCDate()} de ${MO[x.getUTCMonth()]}`;
  if (e.all_day) return `${day} · dia inteiro`;
  const hm = (iso: string) => { const l = lisbonLocal(iso); return `${l.slice(9, 11)}:${l.slice(11, 13)}`; };
  return `${day} · ${hm(e.starts_at)}${e.ends_at ? `–${hm(e.ends_at)}` : ''}`;
}

/** O texto que vai no convite (e-mail e calendário): o link para responder. */
export const inviteText = (url: string) => `Diz se vais (e vê o mapa): ${url}`;

/** Um link difícil de adivinhar (24 letras e algarismos). */
export function newToken(): string {
  const a = new Uint8Array(18);
  crypto.getRandomValues(a);
  return btoa(String.fromCharCode(...a)).replace(/[+/=]/g, '').slice(0, 24);
}
