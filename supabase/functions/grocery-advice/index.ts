// Conselhos do supermercado: a app manda só o resumo (gasto por mês, lojas, consumo estimado por produto, cobertura das
// faturas) e o Claude devolve 3 a 5 conselhos curtos em português de Portugal. Nada de faturas nem de nomes.
// A chave do Claude fica em Administração → Números (nikki.ai_config).
import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { claude, logUsage, MODEL, text, why } from '../_shared/claude.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { db: { schema: 'nikki' }, auth: { persistSession: false } });
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type, apikey, x-client-info', 'access-control-allow-methods': 'POST, OPTIONS' };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'content-type': 'application/json' } });
const PROMPT = `És um conselheiro de poupança doméstica em Portugal, prático e simpático, que fala com um casal (tratamento por «vocês»).
Recebes o resumo do supermercado da casa nos últimos meses: gasto médio por mês, lojas e a parte de cada uma, e o consumo
habitual estimado por produto (quantidade e euros por mês). As faturas lidas são só uma parte das compras: a cobertura
indica quanto; com cobertura baixa, sê prudente e diz que é uma estimativa.
Dá 3 a 5 conselhos concretos, com números quando fizer sentido (ex.: «Leite: ~14 l por mês; em pack de 6 na marca da loja
poupam ~3 € por mês»). Ideias: embalagens maiores, marca da loja, juntar compras numa loja mais barata, cortar o que pesa
muito, água da torneira com filtro, congelar, comprar fruta da época. Sem moralismos, sem falar de saúde nem de dietas.
Cada conselho: um título curto (até 6 palavras) e uma frase. Português de Portugal.`;
const SCHEMA = { type: 'object', properties: { tips: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, text: { type: 'string' }, saving: { type: ['number', 'null'] } }, required: ['title', 'text', 'saving'], additionalProperties: false } } }, required: ['tips'], additionalProperties: false };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer /, '');
  if (!(await admin.auth.getUser(jwt)).data.user) return json({ error: 'sem sessão' }, 401);
  const ai = await claude(admin);
  if (!ai) return json({ error: 'Os conselhos começam quando a chave do Claude estiver posta (Administração → Números).' });
  const { summary } = await req.json().catch(() => ({}));
  const body = JSON.stringify(summary ?? {});
  if (body.length > 12000) return json({ error: 'Resumo grande demais.' }, 400);
  let out: string | null;
  try {
    const r = await ai.messages.create({
      model: MODEL, max_tokens: 4000,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      system: PROMPT,
      messages: [{ role: 'user', content: `Resumo: ${body}` }],
    });
    await logUsage(admin, 'conselhos', r);
    out = text(r);
  } catch (err) { const w = why(err); console.error('claude', w.msg); return json({ error: w.msg === 'chave' ? 'O Claude não aceitou a chave. Confirma-a em Administração → Números.' : 'O Claude não respondeu agora. Tenta daqui a pouco.' }); }
  try {
    const tips = JSON.parse(out || '{}').tips ?? [];
    return json({ tips: tips.slice(0, 5) });
  } catch { return json({ error: 'Não percebi a resposta do Claude.' }); }
});
