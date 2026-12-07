import { backend } from "./server";

type CallRow = Record<string, unknown>;
// Reads every call in the range that the signed-in user may see (database policies apply).
export async function callRows(token: string, days: number, columns: string, filters: Record<string, string> = {}) {
  const rows: CallRow[] = [];
  const since = new Date(Date.now() - days * 86400000).toISOString();
  for (let offset = 0; offset < 10_000; offset += 1000) {
    const query = new URLSearchParams({ select: columns, started_at: `gte.${since}`, order: "started_at.desc,id",
      limit: "1000", offset: String(offset), ...filters });
    const page = await backend<CallRow[]>(`/rest/v1/calls?${query}`, token);
    rows.push(...page);
    if (page.length < 1000) break;
  }
  return rows;
}
