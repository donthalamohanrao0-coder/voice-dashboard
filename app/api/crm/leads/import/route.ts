import { backend, HttpError, input, json, membership, report, session } from "../../../../../lib/server";
import { parseLeads } from "../../../../../lib/lead-csv";

export async function POST(request: Request) {
  try {
    const { token } = await session();
    const tenant = new URL(request.url).searchParams.get("workspace") || "";
    const role = await membership(token,tenant);
    if (!["owner","manager"].includes(role)) throw new HttpError(403,"Lead import requires a workspace owner or manager.");
    const body = await input(request);
    if (typeof body.csv !== "string") throw new HttpError(400,"Upload a CSV file.");
    let parsed: ReturnType<typeof parseLeads>;
    try { parsed = parseLeads(body.csv); }
    catch (error) { throw new HttpError(400,(error as Error).message); }
    if (body.commit !== true) return json(parsed);
    if (parsed.errors.length || !parsed.rows.length) throw new HttpError(400,"Fix the invalid rows before importing.");
    const inserted = await backend<{ id: string }[]>("/rest/v1/leads?on_conflict=tenant_id,source,external_id&select=id",token,{
      method: "POST", headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
      body: JSON.stringify(parsed.rows.map(row => ({ ...row, tenant_id: tenant }))),
    });
    return json({ inserted: inserted.length, duplicates: parsed.rows.length - inserted.length },201);
  } catch (error) { return report(error); }
}
