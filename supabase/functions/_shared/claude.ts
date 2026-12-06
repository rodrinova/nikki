// O Claude da NIKKI: a chave fica em nikki.ai_config.anthropic_key (Administração → Números) e só o servidor a lê.
// Cada resposta deixa o custo em nikki.ai_usage (função, modelo, tokens), sem casa nem pessoa.
import Anthropic from 'npm:@anthropic-ai/sdk@1.17.0';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.118.0';

// O Haiku chega para faturas, conselhos e a Nikki, e custa cêntimos por mês.
export const MODEL = Deno.env.get('CLAUDE_MODEL') ?? 'claude-haiku-5-5';

// deno-lint-ignore no-explicit-any
type Db = SupabaseClient<any, any, any>;

export async function claude(admin: Db): Promise<Anthropic | null> {
  const key = Deno.env.get('ANTHROPIC_API_KEY') ?? (await admin.from('ai_config').select('anthropic_key').eq('id', true).maybeSingle()).data?.anthropic_key;
  return key ? new Anthropic({ apiKey: key }) : null;
}

// Dólares por milhão de tokens: entrada, saída. A cache lida custa 10 % da entrada; escrita na cache, 125 %.
const PRICE: Record<string, [number, number]> = {
  'claude-haiku-5-5': [0.1, 0.5], 'claude-sonnet-5-5': [2, 10], 'claude-opus-5-5': [4, 20],
};

/** Guarda o custo de uma resposta (nunca falha a resposta por isso). */
export async function logUsage(admin: Db, fn: string, r: Anthropic.Message) {
  const u = r.usage, [pi, po] = PRICE[r.model] ?? PRICE[MODEL] ?? [0.1, 0.5];
  const cr = u.cache_read_input_tokens ?? 0, cw = u.cache_creation_input_tokens ?? 0;
  const cost = (u.input_tokens * pi + u.output_tokens * po + cr * pi * 0.1 + cw * pi * 1.25) / 1e6;
  try {
    await admin.from('ai_usage').insert({ fn, model: r.model, input_tokens: u.input_tokens, output_tokens: u.output_tokens, cache_read_tokens: cr, cache_write_tokens: cw, cost_usd: Math.round(cost * 1e6) / 1e6 });
  } catch { /* o registo é só para contas */ }
}

/** O texto da resposta, só quando acabou normalmente (recusas e cortes dão null). */
export function text(r: Anthropic.Message): string | null {
  if (r.stop_reason !== 'end_turn') return null;
  return r.content.map((b) => (b.type === 'text' ? b.text : '')).join('') || null;
}

/** Erros da API em português, para o registo e para quem vê. */
export function why(e: unknown): { status: number; msg: string } {
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return { status: 503, msg: 'chave' };
  if (e instanceof Anthropic.RateLimitError) return { status: 503, msg: 'limite' };
  if (e instanceof Anthropic.APIError) return { status: 503, msg: `api ${e.status}` };
  return { status: 500, msg: String(e) };
}
