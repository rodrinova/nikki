import { describe, expect, it } from 'vitest';
import { cleanLine, packLabel, totalQty } from '../receiptline';

describe('receiptline', () => {
  it('soma embalagens nas unidades do consumo', () => {
    expect(totalQty(2, 125, 'g')).toEqual({ qty: 0.25, unit: 'kg' });
    expect(totalQty(6, 1.5, 'l')).toEqual({ qty: 9, unit: 'l' });
    expect(totalQty(4, 33, 'cl')).toEqual({ qty: 1.32, unit: 'l' });
    expect(totalQty(1, 0.734, 'kg')).toEqual({ qty: 0.734, unit: 'kg' });
    expect(totalQty(2, 6, 'un')).toEqual({ qty: 12, unit: 'un' });
  });
  it('limpa a linha: cavalas com peso, marca e desconto', () => {
    const l = cleanLine({ product: 'Cavalas', name: 'Filetes de cavala em azeite', brand: 'Bom Petisco', pack_count: 2, pack_size: 120, pack_unit: 'g', price: 3.48, unit_price: 1.99, unit_price_per: 'un', discount: 0.5, raw: 'CAVALA AZ BP 120G' })!;
    expect(l.qty).toBe(0.24); expect(l.unit).toBe('kg'); expect(l.brand).toBe('Bom Petisco'); expect(l.discount).toBe(0.5);
    expect(packLabel(l)).toBe('2 × 120 g');
    expect(l.family).toBe('Mercearia');
    expect(cleanLine({ product: 'Cavalas', family: 'peixe' })?.family).toBe('Peixe');
  });
  it('sem embalagem conta 1 unidade; sem produto não serve', () => {
    expect(cleanLine({ product: 'Creme facial', pack_count: null })?.qty).toBe(1);
    expect(cleanLine({ product: ' ' })).toBeNull();
    expect(packLabel({ pack_count: 1, pack_size: 1.5, pack_unit: 'l' })).toBe('1,5 l');
    expect(packLabel({ qty: 0.734, unit: 'kg' })).toBe('0,734 kg');
  });
});
