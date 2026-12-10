// Lê prints das apps dos bancos e das corretoras com o Claude e devolve os saldos que lá aparecem, já ligados às contas
// do património de quem pede, com as posições lá dentro (cada ETF, ação ou cripto) quando o print as mostra. Não grava nada: a app mostra o que leu e só guarda depois de a pessoa confirmar.
// Chamada pela app (com a sessão): { casa, images: [{ media_type, data }] }. As imagens não ficam guardadas em lado nenhum.
import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { claude, logUsage, MODEL, text, why } from '../_shared/claude.ts';
import { KINDS } from '../../../src/lib/wealth.ts';
import { cleanPosition } from '../../../src/lib/portfolio.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { db: { schema: 'nikki' }, auth: { persistSession: false } });
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type, apikey, x-client-info', 'access-control-allow-methods': 'POST, OPTIONS' };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'content-type': 'application/json' } });
const IMG = ['image/jpeg', 'image/png', 'image/webp'];
const KIND_LIST = Object.entries(KINDS).map(([k, v]) => `${k} (${v.name})`).join(', ');

const prompt = (accounts: string) => `Estas imagens são capturas de ecrã de apps de bancos e corretoras portuguesas (CGD, Millennium, Santander,
Novo Banco, BPI, Moey, ActivoBank, Revolut, Trade Republic, XTB, DEGIRO, Interactive Brokers, Aforronet/Certificados de Aforro…).
Encontra cada conta, depósito, certificado ou investimento que tenha um saldo ou valor atual e devolve só JSON, com uma linha por conta:
- "label": «<Plataforma> - <conta>» (ver abaixo como reconhecer cada app); num banco sem regras abaixo, o nome como aparece;
- "value": o valor atual em euros (saldo disponível ou valor de mercado; nunca o valor investido, ganhos ou variações);
- "rate": a taxa anual que o print mostre para essa conta (TANB, TAEB, juro, «remuneração»), em %; null se não aparecer;
- "kind": o tipo mais provável, um destes: ${KIND_LIST};
- "match": o número da conta da lista abaixo que é esta mesma conta, ou null se não for nenhuma (na dúvida, null).
  Uma conta é uma plataforma ou um produto (ex.: «XTB - ETF», «Trade Republic», «Revolut Invest»): o mesmo nome de
  plataforma e o mesmo tipo de produto indicam a mesma conta;
- "positions": quando o print mostra o que está DENTRO da conta (cada ETF, ação, cripto ou fundo), uma linha por
  ativo, senão []. Para cada um:
  · "name": o nome completo do ativo (ex.: «Vanguard FTSE All-World UCITS ETF (Acc)», «Apple», «Bitcoin»);
  · "isin": o ISIN se aparecer, ou se tiveres a certeza absoluta pelo nome e ticker (ETFs e ações muito conhecidos); senão null;
  · "ticker": o ticker se aparecer ou for óbvio (VWCE, CSPX, AAPL, BTC); senão null;
  · "kind": etf, acoes, cripto, fundos, obrigacoes ou outro;
  · "value": o valor atual da posição em euros;
  · "cost": o valor investido / custo de compra, se aparecer; senão null;
  · "gain": o ganho ou perda em euros desde a compra (negativo se perde), se aparecer; senão null;
  · "qty": a quantidade (unidades, ações, moedas), se aparecer; senão null.
  Nunca uses a variação do dia como ganho. Se só houver percentagem de ganho, calcula o "gain" em euros a partir do valor.
  O "value" da conta é o total da conta (se o print só mostra as posições, a soma delas mais o dinheiro por investir).
Dinheiro e investimentos da mesma plataforma são SEMPRE duas linhas: o dinheiro (saldo, «cash», conta com juros) numa
linha «<Plataforma> - Dinheiro» (kind remunerada, ou ordem se não render juros) e os investimentos noutra,
«<Plataforma> - Investimentos» (com as posições). A cripto, quando a app a mostra à parte, é uma terceira linha
«<Plataforma> - Cripto» (kind cripto). Nunca somes o dinheiro ao valor dos investimentos.
COMO RECONHECER CADA APP (cada print é de UMA plataforma; descobre-a pelo aspeto desse print, nunca pelos outros):
- Revolut: barra de baixo «Home · Invest · Payments · Crypto · RevPoints». Na Home, cada conta/cofre é um ecrã com o nome
  por cima do saldo («Personal · EUR», «MINI», «OA», «Instant Access Savings» com a TANB): uma linha por cada, com esse nome
  («Revolut - Personal», «Revolut - MINI», «Revolut - Instant Access Savings»). «Invest» → «Brokerage account» (o total inclui
  o «Cash balance»): linha «Revolut - Investimentos». «Crypto» → «Main»: linha «Revolut - Cripto»; «Locked Earning» (cripto
  em staking): linha «Revolut - Locked Earning», kind cripto. Nas posições, a percentagem vermelha/verde ao lado do valor é o
  ganho desde a compra (▼ = perda): calcula "gain" = valor − valor/(1+pct) (com pct negativo nas perdas).
- Trading 212: logótipo «Λ» azul e título «INVEST» ou «CRYPTO» no topo. «MAIN POT» é dinheiro com juros: linha
  «Trading 212 - Dinheiro» (kind remunerada), mesmo que esteja no ecrã INVEST. «INVESTMENTS»: linha «Trading 212 - Investimentos».
  «CRYPTO»: linha «Trading 212 - Cripto» (o CASH desse ecrã, se > 0, vai para «Trading 212 - Dinheiro»). Cada posição mostra
  a quantidade e o ticker («38.84 VWCE») e o ganho desde a compra («−€50.12 (0.77%)»: o sinal e a cor dizem se é perda).
- Trade Republic: fundo preto, separadores «Wealth | Cash». «Cash» → «Available»: linha «Trade Republic - Dinheiro» (o
  «Interest» é o juro já recebido, não é a taxa nem um saldo). «Wealth» → «Investments» com «Since buy»: linha
  «Trade Republic - Investimentos»; o número a verde/vermelho à direita é o ganho desde a compra e o valor cinzento por baixo
  do nome é o valor da posição. Os «Savings Plans» são o valor do plano mensal, não um saldo: ignora.
- XTB: separadores «Open · Pending · Closed · Cash operations», etiqueta «Stock»/«ETF» ao lado do nome, linhas «quantidade @
  preço médio», o valor à direita e por baixo o ganho («1 954.87 (207.72%)»; com «-» é perda). Ações: linha «XTB - Ações».
  Planos de investimento da XTB (ecrãs com um nome próprio no topo, como «USA \\ S&P500», «World + USA \\ Tech»,
  «IND \\ MSCI», «RodriCR ETF», e separadores «Overview · Performance · Closed positions», linhas «Current x% (Target y%)»
  e uma linha «Cash»): TODOS os planos são UMA conta, «XTB - ETF» (kind etf). O valor da conta é a soma dos planos: o total
  de cada plano («6 683.44 EUR») ou, se o total não estiver no print, a soma das posições e do Cash desse plano. As posições
  de todos os planos entram juntas; o mesmo ETF em dois planos (ex.: NASDAQ 100, Core S&P 500) é uma posição só, com os
  valores e os ganhos somados. Nunca chames Trade Republic a um ecrã da XTB.
REGRAS DE LEITURA:
- Lê TODAS as linhas de cada print, até à última visível (meio cortada também, se o valor se ler).
- Vários prints da mesma lista (deslizar para baixo) continuam-se: junta tudo numa conta e não repitas a linha que aparece
  em dois prints (a mesma posição com o mesmo valor ou quase).
- O ticker é o que está escrito no print (VWCE é o Vanguard All-World Acc; VWRP é outro). Não troques tickers.
- O "value" de uma conta de investimento é o total que a app mostra para essa conta (com o dinheiro por investir); se não
  houver total, é a soma das posições.
- Nunca juntes duas plataformas na mesma linha, nem somes contas diferentes. Antes de responder, confirma: cada linha tem
  o nome de UMA plataforma, e o valor de cada conta é o que essa plataforma mostra (não a soma com outra).
- Nomes dos ETF nas apps: «FTSE All-World USD (Acc)» na Trade Republic e «Vanguard FTSE All-World (Acc)» noutras são o
  mesmo fundo (ISIN IE00BK5BQT80; tickers VWCE/VWRA). «Core S&P 500» é o iShares Core S&P 500 (ISIN IE00B5BMR087),
  «NASDAQ 100» da iShares é o IE00B53SZB19, «Core MSCI World» é o IE00B4L5Y983, «MSCI World Information Tech» da Xtrackers
  é o IE00BM67HT60 (XDWT). Usa estes ISIN quando o nome bater; nos outros, só com certeza.
Não inventes contas: só o que se lê nas imagens. Se a mesma conta aparecer em várias imagens, uma linha só.
Ignora cartões de crédito, empréstimos, movimentos e totais gerais da app.
As contas que já existem (com as posições que já se conhecem):
${accounts}`;

const SCHEMA = {
  type: 'object',
  properties: {
    lines: { type: 'array', items: { type: 'object', properties: {
      label: { type: 'string' }, value: { type: 'number' }, rate: { type: ['number', 'null'] },
      kind: { type: 'string', description: 'um dos tipos da lista' }, match: { type: ['integer', 'null'] },
      positions: { type: 'array', items: { type: 'object', properties: {
        name: { type: 'string' }, isin: { type: ['string', 'null'] }, ticker: { type: ['string', 'null'] }, kind: { type: 'string' },
        value: { type: 'number' }, cost: { type: ['number', 'null'] }, gain: { type: ['number', 'null'] }, qty: { type: ['number', 'null'] },
      }, required: ['name', 'isin', 'ticker', 'kind', 'value', 'cost', 'gain', 'qty'], additionalProperties: false } },
    }, required: ['label', 'value', 'rate', 'kind', 'match', 'positions'], additionalProperties: false } },
  },
  required: ['lines'],
  additionalProperties: false,
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer /, '');
  const uid = (await admin.auth.getUser(jwt)).data.user?.id;
  if (!uid) return json({ error: 'sem sessão' }, 401);
  const { casa, images } = await req.json().catch(() => ({}));
  const { data: m } = await admin.from('memberships').select('role').eq('household_id', casa).eq('profile_id', uid).maybeSingle();
  if (!m || m.role === 'staff') return json({ error: 'não autorizado' }, 403);
  const imgs = (Array.isArray(images) ? images : []).filter((i) => i && IMG.includes(i.media_type) && typeof i.data === 'string' && i.data.length < 3_000_000).slice(0, 20);
  if (!imgs.length) return json({ error: 'Não chegou nenhuma imagem.' }, 400);
  const ai = await claude(admin);
  if (!ai) return json({ error: 'A leitura dos prints começa quando a chave do Claude estiver posta.' }, 503);
  // Só as contas de quem pede e as dos dois (as do outro não se atualizam por aqui). Vão só os nomes e os tipos.
  const { data: acc } = await admin.from('assets').select('id, name, kind, owner_id').eq('household_id', casa).eq('archived', false).or(`owner_id.is.null,owner_id.eq.${uid}`).order('created_at');
  const list = (acc ?? []) as { id: string; name: string; kind: string }[];
  // Os nomes das posições já conhecidas ajudam a manter os mesmos nomes de um mês para o outro.
  const { data: hs } = list.length ? await admin.from('holdings').select('asset_id, name, ticker').in('asset_id', list.map((a) => a.id)) : { data: [] };
  const known = (id: string) => ((hs ?? []) as { asset_id: string; name: string; ticker: string | null }[]).filter((h) => h.asset_id === id).map((h) => h.ticker ? `${h.name} [${h.ticker}]` : h.name).slice(0, 30);
  const names = list.length ? list.map((a, i) => { const k = known(a.id); return `${i}: ${a.name} (${a.kind})${k.length ? ` — posições: ${k.join('; ')}` : ''}`; }).join('\n') : '(nenhuma)';
  let out: string | null;
  try {
    const r = await ai.messages.create({
      model: MODEL, max_tokens: 20000,
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content: [
        ...imgs.map((i) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: i.media_type as 'image/jpeg', data: i.data } })),
        { type: 'text', text: prompt(names) },
      ] }],
    });
    await logUsage(admin, 'patrimonio', r);
    out = text(r);
  } catch (err) { const w = why(err); console.error('claude', w.msg); return json({ error: 'A leitura está em pausa do nosso lado. Escreve os valores à mão ou tenta mais tarde.' }, w.status); }
  let parsed: { lines?: { label: string; value: number; rate: number | null; kind: string; match: number | null; positions?: unknown[] }[] } = {};
  try { parsed = JSON.parse(out || '{}'); } catch { return json({ error: 'Não percebi os prints.' }, 422); }
  const lines = (parsed.lines ?? []).filter((l) => l && typeof l.value === 'number' && Number.isFinite(l.value) && l.value >= 0 && l.value < 1e9).slice(0, 40).map((l) => ({
    label: String(l.label).slice(0, 80),
    value: Math.round(l.value * 100) / 100,
    rate: typeof l.rate === 'number' && l.rate >= 0 && l.rate <= 30 ? Math.round(l.rate * 100) / 100 : null,
    kind: l.kind in KINDS ? l.kind : 'outro',
    // A app recebe o id (não o número), para não depender da ordem.
    match: typeof l.match === 'number' && list[l.match] ? list[l.match].id : null,
    positions: (Array.isArray(l.positions) ? l.positions : []).map((p) => cleanPosition(p as Record<string, unknown>)).filter((p) => p !== null).slice(0, 60),
  }));
  if (!lines.length) return json({ error: 'Não encontrei saldos nestes prints.', lines: [] }, 422);
  return json({ lines });
});
