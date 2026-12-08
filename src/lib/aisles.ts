// Os corredores da lista de compras: cada item vai para o seu pelo nome (o resto fica em «Mercearia»).
export const AISLES: [string, RegExp][] = [
  // Antes de tudo: bolachas e biscoitos são mercearia, mesmo os «de água e sal».
  ['Mercearia', /bolach|biscoit|tostinh/i],
  ['Fruta e legumes', /banan|maç|pera|laranj|limã|uva|morang|tomat|alface|espinafr|cenour|batat|cebol|alho|courget|pepin|abacat|fruta|legum|brócol|cogumel|kiwi|melão|melanc|ananás/i],
  ['Talho e peixe', /frango|peru|carne|vaca|porco|bife|picad|salsich|fiambre|presunt|chouri|salmão|pescad|bacalhau|atum fresco|peixe|camar|polvo|lula/i],
  ['Laticínios e ovos', /leite|iogurt|queij|mantei|natas|ovos?\b|kefir|requeij/i],
  ['Padaria', /pão|pães|bolo|croissant|tosta|broa/i],
  ['Congelados', /congelad|gelado|ervilh/i],
  ['Bebidas', /água|sumo|vinho|cervej|refrig|coca|chá\b/i],
  ['Limpeza e casa', /detergent|lixívia|esponj|papel|guardanap|sacos|amaciad|lava/i],
  ['Higiene', /champô|gel de banho|sabonete|pasta de dentes|escova|desodoriz|algodão|lenços/i],
];
export const aisleOf = (n: string) => AISLES.find(([, re]) => re.test(n))?.[0] ?? 'Mercearia';
