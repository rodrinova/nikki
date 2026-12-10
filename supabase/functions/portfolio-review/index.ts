// Análise da carteira de investimento pelo Claude (Sonnet): observações e ideias, assinaladas como feitas por IA e
// sem pretensão de aconselhamento financeiro. Só entra a carteira de quem pede (as suas contas e as dos dois); as do
// outro nunca vão. Chamada pela app (com a sessão): { casa, trigger: 'pedido' | 'mensal' }. A análise mensal só corre
// se a última (pedida ou mensal) tiver mais de 30 dias; a pedido, uma por semana (sem limite para quem administra a app). Guarda o resultado em nikki.portfolio_reviews (só quem pediu o lê).
import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { claude, logUsage, text, why } from '../_shared/claude.ts';
import { byKind, currentPositions, groupBySecurity, perf, POS_KIND, type HoldingRow, type HoldingSnap } from '../../../src/lib/portfolio.ts';
import { familyOfKind } from '../../../src/lib/inventory.ts';
import { KINDS, type AssetKind } from '../../../src/lib/wealth.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { db: { schema: 'nikki' }, auth: { persistSession: false } });
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type, apikey, x-client-info', 'access-control-allow-methods': 'POST, OPTIONS' };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'content-type': 'application/json' } });
const MODEL = Deno.env.get('CLAUDE_REVIEW_MODEL') ?? 'claude-sonnet-5-5';

const SYSTEM = `Escreves para a NIKKI, uma app de finanças da casa, em português de Portugal (nunca do Brasil), sem marcar género
(nada de «estás preparado/a»: «tens», «convém», «vale a pena»). Tom: curto, o benefício primeiro, uma piada leve de vez em
quando, nunca culpa nem sermão.
Recebes a carteira de investimento de uma pessoa em Portugal: as posições (juntas por ativo, com as plataformas onde estão),
o peso de cada tipo, o custo e o ganho quando se sabem, contas ainda sem detalhe e o contexto da poupança em dinheiro.
Faz uma leitura educativa da carteira:
- o que está bem (com honestidade, sem lisonja);
- concentração (um ativo, um setor, um país, uma moeda), sobreposição entre ETFs (ex.: All-World + S&P 500 repetem os EUA),
  peso de ações individuais e de cripto, o mesmo ativo espalhado por várias plataformas (mais custos e mais trabalho),
  custos conhecidos dos produtos quando tiveres a certeza, liquidez face à poupança em dinheiro;
- ideias concretas a considerar, formuladas como hipóteses («pode valer a pena…», «uma opção é…»), nunca ordens.
Regras firmes:
- Não és consultor financeiro nem de investimentos e não o dês a entender. Não prometas retornos, não prevejas preços, não
  digas para comprar ou vender um título concreto numa quantia concreta.
- Não inventes dados. Se não reconheces um ativo ou não sabes um custo, diz que não sabes.
- Fala de impostos só em termos gerais (ex.: «vender realiza mais-valias, que pagam imposto») e sugere confirmar.
- Usa só os números que recebes; arredonda para leitura fácil.`;

const SCHEMA = {
  type: 'object',
  properties: {
    resumo: { type: 'string', description: 'Duas ou três frases: o retrato da carteira.' },
    pontos: { type: 'array', items: { type: 'object', properties: {
      tipo: { type: 'string', description: 'bom, atencao ou ideia' },
      titulo: { type: 'string', description: 'Até 8 palavras.' },
      texto: { type: 'string', description: 'Uma a três frases, com os números que importam.' },
    }, required: ['tipo', 'titulo', 'texto'], additionalProperties: false } },
    perguntas: { type: 'array', items: { type: 'string' }, description: 'Até 3 perguntas para a pessoa pensar (horizonte, objetivo, risco).' },
  },
  required: ['resumo', 'pontos', 'perguntas'],
  additionalProperties: false,
};

const eur = (n: number) => `${Math.round(n).toLocaleString('pt-PT')} €`;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer /, '');
  const uid = (await admin.auth.getUser(jwt)).data.user?.id;
  if (!uid) return json({ error: 'sem sessão' }, 401);
  const { casa, trigger } = await req.json().catch(() => ({}));
  const kind = trigger === 'mensal' ? 'mensal' : 'pedido';
  const { data: m } = await admin.from('memberships').select('role').eq('household_id', casa).eq('profile_id', uid).maybeSingle();
  if (!m || m.role === 'staff') return json({ error: 'não autorizado' }, 403);

  // Limites: a mensal só corre se não houve análise nenhuma (pedida ou mensal) nos últimos 30 dias, por isso um pedido
  // perto da data deixa a mensal sem efeito. A pedido: uma por semana, exceto para quem administra a app.
  const { data: last } = await admin.from('portfolio_reviews').select('created_at').eq('profile_id', uid).order('created_at', { ascending: false }).limit(1);
  const age = last?.length ? (Date.now() - new Date(last[0].created_at).getTime()) / 86_400_000 : Infinity;
  if (kind === 'mensal' && age < 30) return json({ skipped: true });
  if (kind === 'pedido' && age < 7) {
    const { data: adm } = await admin.from('app_admins').select('profile_id').eq('profile_id', uid).maybeSingle();
    if (!adm) {
      const next = new Date(new Date(last![0].created_at).getTime() + 7 * 86_400_000);
      return json({ error: `Uma análise por semana: a próxima pode ser pedida a ${next.toLocaleDateString('pt-PT', { day: 'numeric', month: 'long', timeZone: 'Europe/Lisbon' })}. A carteira agradece a calma.`, next: next.toISOString() }, 429);
    }
  }

  // Só as contas de quem pede e as dos dois.
  const { data: acc } = await admin.from('assets').select('id, name, kind, owner_id').eq('household_id', casa).eq('archived', false).or(`owner_id.is.null,owner_id.eq.${uid}`);
  const accounts = (acc ?? []) as { id: string; name: string; kind: string; owner_id: string | null }[];
  const ids = accounts.map((a) => a.id);
  if (!ids.length) return json({ error: 'Ainda não há carteira para analisar.' }, 422);
  const [{ data: hs }, { data: hsn }, { data: asn }] = await Promise.all([
    admin.from('holdings').select('id, asset_id, key, name, isin, ticker, kind').in('asset_id', ids),
    admin.from('holding_snapshots').select('holding_id, on_date, value, cost').eq('household_id', casa),
    admin.from('asset_snapshots').select('asset_id, on_date, value').in('asset_id', ids),
  ]);
  const pos = currentPositions((hs ?? []) as HoldingRow[], (hsn ?? []) as HoldingSnap[]);
  const latest = new Map<string, { on: string; v: number }>();
  for (const s of (asn ?? []) as { asset_id: string; on_date: string; value: string }[]) { const c = latest.get(s.asset_id); if (!c || c.on < s.on_date) latest.set(s.asset_id, { on: s.on_date, v: Number(s.value) }); }
  const name = (id: string) => accounts.find((a) => a.id === id)?.name ?? '?';
  const withPos = new Set(pos.map((p) => p.asset_id));
  const undetailed = accounts.filter((a) => familyOfKind(a.kind) === 'investimentos' && !withPos.has(a.id) && (latest.get(a.id)?.v ?? 0) > 0);
  if (!pos.length && !undetailed.length) return json({ error: 'Ainda não há investimentos para analisar. Junta prints das corretoras em «Atualizar valores».' }, 422);

  const groups = groupBySecurity(pos), total = perf(pos), kinds = byKind(pos);
  const undetailedTotal = undetailed.reduce((t, a) => t + (latest.get(a.id)?.v ?? 0), 0);
  const all = total.value + undetailedTotal;
  const cash = (fam: string) => accounts.filter((a) => familyOfKind(a.kind) === fam).reduce((t, a) => t + (latest.get(a.id)?.v ?? 0), 0);
  const basis = {
    on: new Date().toISOString().slice(0, 10),
    total: Math.round(all), detailed: Math.round(total.value), gain: total.gain === null ? null : Math.round(total.gain), pct: total.pct,
    positions: groups.map((g) => ({ name: g.name, isin: g.isin, ticker: g.ticker, kind: g.kind, value: Math.round(g.perf.value), gain: g.perf.gain === null ? null : Math.round(g.perf.gain), platforms: g.items.map((i) => name(i.asset_id)) })),
    undetailed: undetailed.map((a) => ({ name: a.name, kind: a.kind, value: Math.round(latest.get(a.id)?.v ?? 0) })),
  };
  const lines = [
    `Carteira de investimento: ${eur(all)} no total (${eur(total.value)} com o detalhe das posições).`,
    total.gain !== null ? `Ganho desde a compra, onde se sabe o custo (${Math.round(total.covered * 100)}% do valor detalhado): ${eur(total.gain)} (${((total.pct ?? 0) * 100).toFixed(1)}%).` : 'O custo de compra não é conhecido.',
    `Peso por tipo: ${kinds.map((k) => `${POS_KIND[k.kind]} ${Math.round((k.value / (total.value || 1)) * 100)}%`).join(', ') || '—'}.`,
    '', 'Posições (juntas por ativo):',
    ...groups.map((g) => `- ${g.name}${g.ticker ? ` [${g.ticker}]` : ''}${g.isin ? ` ISIN ${g.isin}` : ''} · ${POS_KIND[g.kind]} · ${eur(g.perf.value)} (${Math.round((g.perf.value / (total.value || 1)) * 100)}%)${g.perf.gain !== null ? ` · ganho ${eur(g.perf.gain)}` : ''} · em ${g.items.map((i) => `${name(i.asset_id)} ${eur(i.value)}`).join(' + ')}`),
    ...(undetailed.length ? ['', 'Contas de investimento ainda sem detalhe das posições:', ...undetailed.map((a) => `- ${a.name} (${KINDS[a.kind as AssetKind]?.name ?? a.kind}): ${eur(latest.get(a.id)?.v ?? 0)}`)] : []),
    '', `Contexto: dinheiro em contas ${eur(cash('contas'))}; poupança garantida (depósitos, certificados) ${eur(cash('garantida'))}.`,
  ].join('\n');

  const ai = await claude(admin);
  if (!ai) return json({ error: 'A análise começa quando a chave do Claude estiver posta.' }, 503);
  let out: string | null;
  let model = MODEL;
  try {
    const r = await ai.messages.create({
      model: MODEL, max_tokens: 6000, system: SYSTEM,
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content: lines }],
    });
    model = r.model;
    await logUsage(admin, 'carteira', r);
    out = text(r);
  } catch (err) { const w = why(err); console.error('claude', w.msg); return json({ error: 'A análise está em pausa do nosso lado. Tenta mais tarde.' }, w.status); }
  let review: { resumo?: string; pontos?: { tipo: string; titulo: string; texto: string }[]; perguntas?: string[] };
  try { review = JSON.parse(out || '{}'); } catch { return json({ error: 'A análise veio baralhada. Tenta outra vez.' }, 422); }
  if (!review.resumo) return json({ error: 'A análise veio vazia. Tenta outra vez.' }, 422);
  review.pontos = (review.pontos ?? []).slice(0, 8).map((p) => ({ ...p, tipo: ['bom', 'atencao', 'ideia'].includes(p.tipo) ? p.tipo : 'ideia' }));
  review.perguntas = (review.perguntas ?? []).slice(0, 3);
  const { data: row, error } = await admin.from('portfolio_reviews').insert({ household_id: casa, profile_id: uid, trigger: kind, model, basis, review }).select('id, created_at, trigger, model, basis, review').single();
  if (error) return json({ error: error.message }, 500);
  return json({ review: row });
});
