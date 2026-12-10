import { describe, expect, it } from 'vitest';
import { parseBalance, ageLabel, changeSince, daysBetween, familyOfKind, isStale, matchAccount, needsRate, norm, yields } from '../inventory';

describe('inventário do património', () => {
  it('conta os dias sem se enganar na mudança da hora', () => {
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2);
    expect(daysBetween('2026-10-24', '2026-10-26')).toBe(2);
    expect(daysBetween('2026-12-09', '2026-12-09')).toBe(0);
  });
  it('diz a idade de um valor em texto curto', () => {
    expect(ageLabel('2026-12-09', '2026-12-09')).toBe('hoje');
    expect(ageLabel('2026-12-08', '2026-12-09')).toBe('ontem');
    expect(ageLabel('2026-10-30', '2026-12-09')).toBe('há 40 dias');
    expect(ageLabel('2026-07-26', '2026-12-09')).toBe('há 4 meses');
    expect(ageLabel(null, '2026-12-09')).toBe('sem valor');
  });
  it('um valor com mais de 35 dias está velho', () => {
    expect(isStale('2026-11-04', '2026-12-09')).toBe(false);
    expect(isStale('2026-11-03', '2026-12-09')).toBe(true);
    expect(isStale(null, '2026-12-09')).toBe(true);
  });
  it('pergunta o rendimento só na dúvida', () => {
    expect(needsRate({ kind: 'remunerada', expected_return: '0.00' })).toBe(true);
    expect(needsRate({ kind: 'remunerada', expected_return: '0.00', return_set_at: '2026-12-01' })).toBe(false);
    expect(needsRate({ kind: 'remunerada', expected_return: 2.4 })).toBe(false);
    expect(needsRate({ kind: 'ordem', expected_return: 0 })).toBe(false);
    expect(needsRate({ kind: 'casa', expected_return: 0 })).toBe(false);
    expect(yields('etf')).toBe(true);
    expect(yields('cripto')).toBe(false);
  });
  it('compara o total com o de há um mês', () => {
    const pts = [{ on: '2026-10-01', v: 100 }, { on: '2026-11-05', v: 120 }, { on: '2026-12-09', v: 150 }];
    expect(changeSince(pts)).toEqual({ delta: 30, since: '2026-11-05' });
    expect(changeSince([{ on: '2026-12-01', v: 1 }, { on: '2026-12-09', v: 2 }])).toBeNull();
    expect(changeSince([])).toBeNull();
  });
  it('arruma os tipos em quatro famílias', () => {
    expect(familyOfKind('remunerada')).toBe('contas');
    expect(familyOfKind('aforro')).toBe('garantida');
    expect(familyOfKind('ppr')).toBe('investimentos');
    expect(familyOfKind('carro')).toBe('bens');
  });
  it('liga uma linha do print à conta certa', () => {
    const acc = [{ id: 'a', name: 'ETF MSCI World' }, { id: 'b', name: 'Conta poupança' }, { id: 'c', name: 'Certificados de Aforro' }];
    expect(matchAccount({ label: 'x', match: 'b' }, acc)).toBe('b');
    expect(matchAccount({ label: 'iShares — ETF MSCI World Acc', match: null }, acc)).toBe('a');
    expect(matchAccount({ label: 'CONTA POUPANÇA', match: null }, acc)).toBe('b');
    expect(matchAccount({ label: 'Depósito', match: null }, acc)).toBeNull();
    expect(matchAccount({ label: 'conta', match: 'z' }, acc)).toBeNull();
    expect(norm('Poupança Já!')).toBe('poupanca ja');
  });
  it('lê valores escritos como no banco', () => {
    expect(parseBalance('12 345,67 €')).toBe('12345.67');
    expect(parseBalance('12.345,6')).toBe('12345.60');
    expect(parseBalance('12.345')).toBe('12345.00');
    expect(parseBalance('1234.5')).toBe('1234.50');
    expect(parseBalance('0')).toBe('0.00');
    expect(parseBalance('abc')).toBeNull();
    expect(parseBalance('')).toBeNull();
  });
});
