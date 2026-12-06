// As famílias do supermercado: o consumo habitual agrupa-se por elas (e abre-se para ver os produtos).
// «Outros» (livros, revistas, brinquedos, eletrodomésticos…) não conta como consumo habitual.
export const FAMILIES = [
  'Frutas e legumes', 'Peixe', 'Carne', 'Charcutaria e queijos', 'Laticínios e ovos', 'Padaria', 'Mercearia',
  'Pequeno-almoço', 'Bebidas', 'Congelados', 'Higiene e beleza', 'Limpeza e casa', 'Bebé', 'Animais', 'Outros',
] as const;
export type Family = (typeof FAMILIES)[number];
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const BY = new Map(FAMILIES.map((f) => [fold(f), f]));
/** A família certa a partir do que o leitor devolveu (null se não for nenhuma da lista). */
export const familyOf = (s: unknown): Family | null => (typeof s === 'string' ? BY.get(fold(s)) ?? null : null);
