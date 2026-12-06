// Apagar com «Desfazer»: guarda a linha (e o que depende dela) antes de apagar; ao desfazer, volta tudo como estava.
// Uma despesa leva consigo as linhas da fatura e os pagamentos de contas (apagados em cascata) e as ligações a
// carros, prazos, tarefas da casa, pagamentos da ajuda e prendas (que ficam sem a despesa).
import { supabase } from './supabase';

type Row = Record<string, unknown>;
const CASCADE = ['receipt_items', 'bill_payments'] as const;
const LINKS = ['car_logs', 'deadlines', 'chore_logs', 'hk_paid', 'xmas_gifts'] as const;
const GENERATED: Record<string, string[]> = { expenses: ['owed'] };
const strip = (table: string, r: Row) => { const o = { ...r }; for (const k of GENERATED[table] ?? []) delete o[k]; return o; };

export interface Removed { restore: () => Promise<string | null> }

/** Apaga as linhas (por id) e devolve como as repor. Erro → mensagem. */
export async function removeWithUndo(table: string, ids: string[]): Promise<Removed | string> {
  if (!ids.length) return { restore: async () => null };
  const { data: rows, error: e0 } = await supabase.from(table).select('*').in('id', ids);
  if (e0) return e0.message;
  const kept: Record<string, Row[]> = {}, links: Record<string, string[]> = {};
  if (table === 'expenses') {
    for (const t of CASCADE) kept[t] = ((await supabase.from(t).select('*').in('expense_id', ids)).data ?? []) as Row[];
    for (const t of LINKS) links[t] = (((await supabase.from(t).select('id, expense_id').in('expense_id', ids)).data ?? []) as Row[]).map((r) => `${r.id}|${r.expense_id}`);
  }
  const { error } = await supabase.from(table).delete().in('id', ids);
  if (error) return error.message;
  return {
    restore: async () => {
      const { error: e1 } = await supabase.from(table).insert((rows ?? []).map((r) => strip(table, r as Row)));
      if (e1) return e1.message;
      for (const [t, rs] of Object.entries(kept)) if (rs.length) await supabase.from(t).insert(rs);
      for (const [t, pairs] of Object.entries(links)) for (const p of pairs) { const [id, eid] = p.split('|'); await supabase.from(t).update({ expense_id: eid }).eq('id', id); }
      return null;
    },
  };
}
