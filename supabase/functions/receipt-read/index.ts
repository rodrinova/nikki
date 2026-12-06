// Lê a fatura de uma despesa de supermercado com o Claude e guarda cada linha como produto simples (nikki.receipt_items).
// Chamada pela app (com a sessão) depois de anexar a fatura: { expense_id }. A chave do Claude fica em Administração → Números.
// A fatura nunca sai do bucket privado sem ser por aqui.
import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { claude, logUsage, MODEL, text, why } from '../_shared/claude.ts';
import { cleanLine, type ReadLine } from '../../../src/lib/receiptline.ts';
import { FAMILIES } from '../../../src/lib/families.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { db: { schema: 'nikki' }, auth: { persistSession: false } });
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type, apikey, x-client-info', 'access-control-allow-methods': 'POST, OPTIONS' };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'content-type': 'application/json' } });
const PROMPT = `És um leitor de talões de supermercado portugueses (Continente, Pingo Doce, Lidl, Mercadona, Auchan, Aldi, Minipreço…).
Lê o talão linha a linha e devolve só JSON. Ignora totais, IVA, descontos gerais do talão, sacos, cartão de cliente e pagamentos.
Para cada produto:
- "raw": o texto da linha como está no talão;
- "product": o tipo de produto, curto e genérico, em português de Portugal, no plural quando se conta (para somar o consumo
  de vários meses): «Cavalas», «Leite meio-gordo», «Creme facial», «Bananas», «Água», «Papel higiénico»;
- "name": o que é mesmo, sem a marca, por extenso e legível: «Filetes de cavala em azeite», «Creme facial hidratante Q10 dia»,
  «Leite meio-gordo UHT», «Água mineral natural». Desfaz as abreviaturas do talão (AZ = azeite, M/G = meio-gordo, HIDR = hidratante);
- "brand": a marca, se se perceber (Nivea, Bom Petisco, Mimosa, Luso…); a marca da loja conta (Continente, Pingo Doce, Milbona,
  Hacendado, Auchan…); null se não se souber;
- a embalagem, como na prateleira: "pack_count" (quantas embalagens/unidades se levaram), "pack_size" (o tamanho de cada uma) e
  "pack_unit" (g, kg, ml, cl, l ou un). Exemplos: 2 latas de cavala de 120 g → 2, 120, "g"; pack de 6 garrafas de 1,5 L → 6, 1.5, "l";
  bananas ao peso 0,734 kg → 1, 0.734, "kg"; dúzia de ovos → 1, 12, "un"; 3 iogurtes soltos → 3, 1, "un"; um creme de 50 ml → 1, 50, "ml".
  O tamanho vem quase sempre no nome (120G, 1,5L, 6X33CL, 50ML); nos produtos ao peso, a linha traz os kg e o preço por kg.
  Se não houver tamanho nenhum, usa "un" com tamanho 1;
- "price": o valor pago pela linha, em euros, já com o desconto da linha;
- "unit_price" e "unit_price_per": o preço por unidade (un), por kg ou por litro (l) quando o talão o mostra (ao peso, «2 X 1,99»…);
  null se não houver;
- "discount": o desconto dessa linha em euros, positivo (promoções, cupões, «poupança»); null se não houver;
- "family": a família do produto, uma destas: ${FAMILIES.join(', ')}. Usa as secções do talão quando as houver
  (Peixaria → Peixe; Talho → Carne; Charcutaria&Queijos → Charcutaria e queijos; Laticinios → Laticínios e ovos;
  Mercearia Salgada/Doce e Bens Essenciais → Mercearia; Soft Drinks → Bebidas; Beleza e Higiene → Higiene e beleza).
  Livros, revistas (secção Cultura), brinquedos, roupa, eletrodomésticos e plantas → Outros.
Junta também "date" (AAAA-MM-DD, se aparecer), "total" e "ref" (o número da fatura, ex.: «FS GTB204/061294»).
Em "items" vão TODAS as linhas de produto do talão, uma por linha; só fica vazio se o talão não tiver produto nenhum.`;
const SCHEMA = {
  type: 'object',
  properties: {
    date: { type: ['string', 'null'] }, total: { type: ['number', 'null'] }, ref: { type: ['string', 'null'] },
    items: { type: 'array', items: { type: 'object', properties: {
      raw: { type: 'string' }, product: { type: 'string' }, name: { type: ['string', 'null'] }, brand: { type: ['string', 'null'] },
      pack_count: { type: ['number', 'null'] }, pack_size: { type: ['number', 'null'] }, pack_unit: { type: ['string', 'null'], description: 'g, kg, ml, cl, l ou un' },
      price: { type: ['number', 'null'] }, unit_price: { type: ['number', 'null'] }, unit_price_per: { type: ['string', 'null'], description: 'un, kg ou l' }, discount: { type: ['number', 'null'] }, family: { type: 'string' },
    }, required: ['raw', 'product', 'name', 'brand', 'pack_count', 'pack_size', 'pack_unit', 'price', 'unit_price', 'unit_price_per', 'discount', 'family'], additionalProperties: false } },
  },
  required: ['date', 'total', 'ref', 'items'],
  additionalProperties: false,
};
const IMG = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];

function b64(buf: ArrayBuffer) {
  let s = ''; const b = new Uint8Array(buf);
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  const ai = await claude(admin);
  if (!ai) return json({ error: 'A fatura ficou guardada. A leitura dos produtos começa quando a chave do Claude estiver posta.' }, 503);
  // O servidor (pg_net, com o segredo das tarefas agendadas) pode pedir uma releitura sem sessão.
  const cron = req.headers.get('x-cron-secret');
  const server = !!cron && cron === (await admin.from('push_config').select('cron_secret').eq('id', true).maybeSingle()).data?.cron_secret;
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer /, '');
  const uid = server ? null : (await admin.auth.getUser(jwt)).data.user?.id;
  if (!server && !uid) return json({ error: 'sem sessão' }, 401);
  const { expense_id } = await req.json().catch(() => ({}));
  const { data: e } = await admin.from('expenses').select('id, household_id, spent_on, receipt_path, paid_by, created_by, other_id').eq('id', expense_id).maybeSingle();
  if (!e || !e.receipt_path) return json({ error: 'despesa sem fatura' }, 404);
  if (!server) {
    const { data: m } = await admin.from('memberships').select('role').eq('household_id', e.household_id).eq('profile_id', uid).maybeSingle();
    if (!m || m.role === 'staff' || ![e.paid_by, e.created_by, e.other_id].includes(uid)) return json({ error: 'não autorizado' }, 403);
  }
  const file = await admin.storage.from('receipts').download(e.receipt_path);
  if (file.error || !file.data) return json({ error: 'não deu para abrir a fatura' }, 404);
  const mime = file.data.type || (e.receipt_path.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');
  const data = b64(await file.data.arrayBuffer());
  const doc = mime === 'application/pdf'
    ? { type: 'document' as const, source: { type: 'base64' as const, media_type: 'application/pdf' as const, data } }
    : { type: 'image' as const, source: { type: 'base64' as const, media_type: (IMG.includes(mime) ? mime : 'image/jpeg') as 'image/jpeg', data } };
  let out: string | null;
  try {
    const r = await ai.messages.create({
      model: MODEL, max_tokens: 16000,
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content: [doc, { type: 'text', text: PROMPT }] }],
    });
    await logUsage(admin, 'faturas', r);
    out = text(r);
  } catch (err) { const w = why(err); console.error('claude', w.msg); return json({ error: 'A fatura ficou guardada. A leitura dos produtos está em pausa do nosso lado: volta a tentar mais tarde em «Ler os produtos».' }, w.status); }
  let parsed: { items?: ReadLine[]; ref?: string | null } = {};
  try { parsed = JSON.parse(out || '{}'); } catch { return json({ error: 'não percebi a fatura' }, 422); }
  const rows = (parsed.items ?? []).map(cleanLine).filter((l) => l !== null).slice(0, 120).map((l) => ({
    household_id: e.household_id, expense_id: e.id, bought_on: e.spent_on, receipt_ref: parsed.ref?.slice(0, 60) ?? null, ...l,
  }));
  // Leitura vazia: não apaga o que lá estava (fica no registo o que veio, para perceber).
  if (!rows.length) { console.error('fatura vazia', (out ?? '').slice(0, 800)); return json({ error: 'Não encontrei produtos nesta fatura.', items: 0 }, 422); }
  await admin.from('receipt_items').delete().eq('expense_id', e.id);
  if (rows.length) { const ins = await admin.from('receipt_items').insert(rows); if (ins.error) return json({ error: ins.error.message }, 500); }
  await admin.from('expenses').update({ receipt_read_at: new Date().toISOString() }).eq('id', e.id);
  return json({ items: rows.length });
});
