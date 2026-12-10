// Lê prints das apps dos bancos e das corretoras com o Claude e devolve os saldos que lá aparecem, já ligados às contas
// do património de quem pede. Não grava nada: a app mostra o que leu e só guarda depois de a pessoa confirmar.
// Chamada pela app (com a sessão): { casa, images: [{ media_type, data }] }. As imagens não ficam guardadas em lado nenhum.
import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { claude, logUsage, MODEL, text, why } from '../_shared/claude.ts';
import { KINDS } from '../../../src/lib/wealth.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { db: { schema: 'nikki' }, auth: { persistSession: false } });
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type, apikey, x-client-info', 'access-control-allow-methods': 'POST, OPTIONS' };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'content-type': 'application/json' } });
const IMG = ['image/jpeg', 'image/png', 'image/webp'];
const KIND_LIST = Object.entries(KINDS).map(([k, v]) => `${k} (${v.name})`).join(', ');

const prompt = (accounts: string) => `Estas imagens são capturas de ecrã de apps de bancos e corretoras portuguesas (CGD, Millennium, Santander,
Novo Banco, BPI, Moey, ActivoBank, Revolut, Trade Republic, XTB, DEGIRO, Interactive Brokers, Aforronet/Certificados de Aforro…).
Encontra cada conta, depósito, certificado ou investimento que tenha um saldo ou valor atual e devolve só JSON, com uma linha por conta:
- "label": o nome como aparece (ex.: «Conta Poupança Mais», «iShares Core MSCI World», «Certificados de Aforro Série F»);
- "value": o valor atual em euros (saldo disponível ou valor de mercado; nunca o valor investido, ganhos ou variações);
- "rate": a taxa anual que o print mostre para essa conta (TANB, TAEB, juro, «remuneração»), em %; null se não aparecer;
- "kind": o tipo mais provável, um destes: ${KIND_LIST};
- "match": o número da conta da lista abaixo que é esta mesma conta, ou null se não for nenhuma (na dúvida, null).
Não inventes contas: só o que se lê nas imagens. Se a mesma conta aparecer em várias imagens, uma linha só.
Ignora cartões de crédito, empréstimos, movimentos e totais gerais da app.
As contas que já existem:
${accounts}`;

const SCHEMA = {
  type: 'object',
  properties: {
    lines: { type: 'array', items: { type: 'object', properties: {
      label: { type: 'string' }, value: { type: 'number' }, rate: { type: ['number', 'null'] },
      kind: { type: 'string', description: 'um dos tipos da lista' }, match: { type: ['integer', 'null'] },
    }, required: ['label', 'value', 'rate', 'kind', 'match'], additionalProperties: false } },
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
  const imgs = (Array.isArray(images) ? images : []).filter((i) => i && IMG.includes(i.media_type) && typeof i.data === 'string' && i.data.length < 3_000_000).slice(0, 8);
  if (!imgs.length) return json({ error: 'Não chegou nenhuma imagem.' }, 400);
  const ai = await claude(admin);
  if (!ai) return json({ error: 'A leitura dos prints começa quando a chave do Claude estiver posta.' }, 503);
  // Só as contas de quem pede e as dos dois (as do outro não se atualizam por aqui). Vão só os nomes e os tipos.
  const { data: acc } = await admin.from('assets').select('id, name, kind, owner_id').eq('household_id', casa).eq('archived', false).or(`owner_id.is.null,owner_id.eq.${uid}`).order('created_at');
  const list = (acc ?? []) as { id: string; name: string; kind: string }[];
  const names = list.length ? list.map((a, i) => `${i}: ${a.name} (${a.kind})`).join('\n') : '(nenhuma)';
  let out: string | null;
  try {
    const r = await ai.messages.create({
      model: MODEL, max_tokens: 4000,
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content: [
        ...imgs.map((i) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: i.media_type as 'image/jpeg', data: i.data } })),
        { type: 'text', text: prompt(names) },
      ] }],
    });
    await logUsage(admin, 'patrimonio', r);
    out = text(r);
  } catch (err) { const w = why(err); console.error('claude', w.msg); return json({ error: 'A leitura está em pausa do nosso lado. Escreve os valores à mão ou tenta mais tarde.' }, w.status); }
  let parsed: { lines?: { label: string; value: number; rate: number | null; kind: string; match: number | null }[] } = {};
  try { parsed = JSON.parse(out || '{}'); } catch { return json({ error: 'Não percebi os prints.' }, 422); }
  const lines = (parsed.lines ?? []).filter((l) => l && typeof l.value === 'number' && Number.isFinite(l.value) && l.value >= 0 && l.value < 1e9).slice(0, 40).map((l) => ({
    label: String(l.label).slice(0, 80),
    value: Math.round(l.value * 100) / 100,
    rate: typeof l.rate === 'number' && l.rate >= 0 && l.rate <= 30 ? Math.round(l.rate * 100) / 100 : null,
    kind: l.kind in KINDS ? l.kind : 'outro',
    // A app recebe o id (não o número), para não depender da ordem.
    match: typeof l.match === 'number' && list[l.match] ? list[l.match].id : null,
  }));
  if (!lines.length) return json({ error: 'Não encontrei saldos nestes prints.', lines: [] }, 422);
  return json({ lines });
});
