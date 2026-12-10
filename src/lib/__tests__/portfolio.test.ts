import { describe, expect, it } from 'vitest';
import { wholeKind, byKind, cleanPosition, currentPositions, groupBySecurity, perf, secKey, type HoldingRow } from '../portfolio';

const h = (id: string, asset_id: string, name: string, isin: string | null, ticker: string | null, kind = 'etf'): HoldingRow => ({ id, asset_id, key: secKey({ isin, ticker, name }), name, isin, ticker, kind });

describe('carteira', () => {
  it('a chave é o ISIN, senão o ticker, senão o nome', () => {
    expect(secKey({ isin: 'ie00bk5bqt80', ticker: 'VWCE', name: 'x' })).toBe('isin:IE00BK5BQT80');
    expect(secKey({ isin: 'não', ticker: 'vwce.de', name: 'x' })).toBe('tk:VWCE');
    expect(secKey({ name: 'Ação Apple' })).toBe('nm:acao apple');
  });
  it('as posições de hoje são as do último dia de cada conta', () => {
    const hs = [h('1', 'A', 'VWCE', null, 'VWCE'), h('2', 'A', 'Tesla', null, 'TSLA', 'acoes'), h('3', 'B', 'VWCE', null, 'VWCE')];
    const ps = currentPositions(hs, [
      { holding_id: '1', on_date: '2026-11-01', value: 100, cost: 90 }, { holding_id: '2', on_date: '2026-11-01', value: 50, cost: null },
      { holding_id: '1', on_date: '2026-12-01', value: 120, cost: 90 }, // a Tesla foi vendida: não aparece em dezembro
      { holding_id: '3', on_date: '2026-10-01', value: 40, cost: '30' },
    ]);
    expect(ps.map((p) => [p.holding.id, p.value]).sort()).toEqual([['1', 120], ['3', 40]]);
  });
  it('junta o mesmo ETF de plataformas diferentes, mesmo quando uma só dá o ticker', () => {
    const p = (hh: HoldingRow, value: number, cost: number | null) => ({ holding: hh, asset_id: hh.asset_id, on: '2026-12-01', value, cost });
    const gs = groupBySecurity([
      p(h('1', 'XTB', 'Vanguard FTSE All-World UCITS ETF (Acc)', 'IE00BK5BQT80', 'VWCE'), 1000, 800),
      p(h('2', 'TR', 'VWCE', null, 'VWCE.DE'), 500, null),
      p(h('3', 'T212', 'FTSE All-World', null, null), 200, 150),
      p(h('4', 'TR', 'Apple', 'US0378331005', 'AAPL', 'acoes'), 300, 200),
    ]);
    expect(gs.length).toBe(3);
    expect(gs[0].key).toBe('isin:IE00BK5BQT80');
    expect(gs[0].items.length).toBe(2);
    expect(gs[0].perf.value).toBe(1500);
    expect(gs[0].perf.gain).toBe(200); // só a parte com custo conhecido
    expect(gs[0].perf.covered).toBeCloseTo(1000 / 1500);
    expect(gs[0].name).toBe('Vanguard FTSE All-World UCITS ETF (Acc)');
  });
  it('ganho e percentagem só onde se sabe o custo', () => {
    expect(perf([{ value: 110, cost: 100 }, { value: 50, cost: null }])).toEqual({ value: 160, cost: 100, gain: 10, pct: 0.1, covered: 110 / 160 });
    expect(perf([{ value: 50, cost: null }]).gain).toBeNull();
  });
  it('pesos por tipo', () => {
    const p = (k: string, v: number) => ({ holding: h(k + v, 'A', k, null, null, k), asset_id: 'A', on: 'x', value: v, cost: null });
    expect(byKind([p('etf', 10), p('cripto', 5), p('etf', 1)])).toEqual([{ kind: 'etf', value: 11 }, { kind: 'cripto', value: 5 }]);
  });
  it('limpa o que vem do print e tira o custo do ganho', () => {
    expect(cleanPosition({ name: 'Bitcoin', kind: 'cripto', value: 1200, gain: 200 })).toMatchObject({ name: 'Bitcoin', cost: 1000, kind: 'cripto', isin: null });
    expect(cleanPosition({ name: 'X', value: -1 })).toBeNull();
    expect(cleanPosition({ name: 'Y', value: 10, kind: 'bolachas', isin: 'IE00BK5BQT80' })).toMatchObject({ kind: 'outro', isin: 'IE00BK5BQT80' });
  });
  it('certificados, depósitos, PPR e salvados entram inteiros na carteira', () => {
    expect(wholeKind('aforro')).toBe('garantido');
    expect(wholeKind('prazo')).toBe('garantido');
    expect(wholeKind('ppr')).toBe('ppr');
    expect(wholeKind('outro', 'salvados')).toBe('salvados');
    expect(wholeKind('etf')).toBeNull();
    expect(wholeKind('remunerada')).toBeNull();
  });
});
