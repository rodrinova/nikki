// O Claude da NIKKI: a chave fica em nikki.ai_config.anthropic_key (Administração → Números) e só o servidor a lê.
import Anthropic from 'npm:@anthropic-ai/sdk@1.17.0';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.118.0';

// O Haiku chega para faturas e conselhos e custa cêntimos por mês.
export const MODEL = Deno.env.get('CLAUDE_MODEL') ?? 'claude-haiku-5-5';

// deno-lint-ignore no-explicit-any
export async function claude(admin: SupabaseClient<any, any, any>): Promise<Anthropic | null> {
  const key = Deno.env.get('ANTHROPIC_API_KEY') ?? (await admin.from('ai_config').select('anthropic_key').eq('id', true).maybeSingle()).data?.anthropic_key;
  return key ? new Anthropic({ apiKey: key }) : null;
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
