import { describe, expect, it } from 'vitest';
import { addressFrom, attendeesOf, bestEmail, isApple, fromPartstat, googleTemplate, toPartstat, validEmail, whenLabel } from '../invite';
import { buildIcs } from '../ical';

const ev = { id: 'e1', title: 'Almoço, aniversário', starts_at: '2027-01-03T13:00:00.000Z', ends_at: '2027-01-03T15:00:00.000Z', all_day: false, location: 'Casa do Pedro\nLargo Capela 4' };

describe('convites', () => {
  it('estado ↔ PARTSTAT', () => {
    expect(toPartstat('yes')).toBe('ACCEPTED');
    expect(fromPartstat('declined')).toBe('no');
    expect(fromPartstat('TENTATIVE')).toBe('maybe');
    expect(fromPartstat(undefined)).toBe('pending');
  });
  it('e-mails', () => {
    expect(validEmail('ana@gmail.com')).toBe(true);
    expect(validEmail(' ana@gmail.com ')).toBe(true);
    expect(validEmail('ana@gmail')).toBe(false);
    expect(validEmail('ana gmail.com')).toBe(false);
  });
  it('o .ics com convidados leva quem convida, os convidados e não leva METHOD', () => {
    const ics = buildIcs('NIKKI', [{ ...ev, organizer: { email: 'rodrigo@icloud.com', name: 'Rodrigo' }, attendees: [{ email: 'ana@gmail.com', name: 'Ana, a prima', partstat: 'ACCEPTED' }, { email: 'rui@x.pt' }], description: 'Diz se vais: https://x/c/abc', sequence: 7 }], new Date('2026-12-21T10:00:00Z'));
    expect(ics).not.toContain('METHOD:');
    expect(ics).toContain('ORGANIZER;CN="Rodrigo":mailto:rodrigo@icloud.com');
    expect(ics.replace(/\r\n /g, '')).toContain('ATTENDEE;CN="Ana, a prima";ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;RSVP=TRUE:mailto:ana@gmail.com');
    expect(ics).toContain('SEQUENCE:7');
    expect(attendeesOf(ics)).toEqual([{ email: 'ana@gmail.com', status: 'yes' }, { email: 'rui@x.pt', status: 'pending' }]);
  });
  it('sem convidados fica como antes (METHOD:PUBLISH)', () => {
    expect(buildIcs('NIKKI', [ev])).toContain('METHOD:PUBLISH');
  });
  it('lê as respostas mesmo dobradas e com outros parâmetros pelo meio', () => {
    const ics = 'BEGIN:VEVENT\r\nATTENDEE;CN=Ana;CUTYPE=INDIVIDUAL;EMAIL=ana@gmail.com;PARTSTAT=DECLINED;SCHEDULE-STATUS=2.0:mai\r\n lto:Ana@Gmail.com\r\nEND:VEVENT';
    expect(attendeesOf(ics)).toEqual([{ email: 'ana@gmail.com', status: 'no' }]);
  });
  it('prefere o e-mail do iCloud de um contacto', () => {
    expect(isApple('Ana@iCloud.com')).toBe(true);
    expect(isApple('ana@me.com')).toBe(true);
    expect(isApple('ana@gmail.com')).toBe(false);
    expect(bestEmail(['ana@gmail.com', ' ana@me.com '])).toBe('ana@me.com');
    expect(bestEmail(['mau', 'ana@gmail.com'])).toBe('ana@gmail.com');
    expect(bestEmail([])).toBeNull();
  });
  it('o endereço da conta iCloud', () => {
    const xml = '<d:multistatus><d:response><d:propstat><d:prop><cal:calendar-user-address-set><d:href>urn:uuid:1</d:href><d:href>mailto:outro@me.com</d:href><d:href>mailto:Rodrigo@icloud.com</d:href></cal:calendar-user-address-set></d:prop></d:propstat></d:response></d:multistatus>';
    expect(addressFrom(xml, 'rodrigo@icloud.com')).toBe('rodrigo@icloud.com');
    expect(addressFrom(xml, 'apple@gmail.com')).toBe('outro@me.com');
    expect(addressFrom('<x/>', 'a@b.pt')).toBeNull();
  });
  it('Google Calendar (Android) e a data por extenso', () => {
    const g = googleTemplate(ev, 'Diz se vais');
    expect(g).toContain('dates=20270103T130000Z%2F20270103T150000Z');
    expect(g).toContain('location=Casa+do+Pedro%2C+Largo+Capela+4');
    expect(googleTemplate({ ...ev, all_day: true, starts_at: '2027-01-03T00:00:00.000Z', ends_at: null }, '')).toContain('dates=20270103%2F20270104');
    expect(whenLabel(ev)).toBe('Domingo, 3 de janeiro · 13:00–15:00');
  });
});
