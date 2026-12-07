import { backend, HttpError, input, json, membership, report, session, unseal } from "../../../lib/server";
import { leadFrom, normalize, providerId, providerPage } from "../../../lib/omnidim";

const SOURCE = "OmniDimension";
type Lead = NonNullable<ReturnType<typeof leadFrom>>;

async function addLeads(token: string, tenant: string, found: Lead[]) {
  const existing = await backend<{ phone: string | null; external_id: string | null }[]>(
    `/rest/v1/leads?tenant_id=eq.${tenant}&select=phone,external_id&limit=10000`, token);
  const known = new Set(existing.flatMap(lead => [lead.phone, lead.external_id]).filter(Boolean));
  const fresh = new Map<string, Lead>();
  for (const lead of found) {
    if (!known.has(lead.external_id) && !(lead.phone && known.has(lead.phone)) && !fresh.has(lead.external_id)) fresh.set(lead.external_id, lead);
  }
  if (!fresh.size) return 0;
  const added = await backend<{ id: string; external_id: string }[]>("/rest/v1/leads?on_conflict=tenant_id,source,external_id&select=id,external_id", token, {
    method: "POST", headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
    body: JSON.stringify([...fresh.values()].map(({ name, phone, external_id, score }) =>
      ({ tenant_id: tenant, name, phone, external_id, score, source: SOURCE }))),
  });
  const notes = added.flatMap(lead => {
    const body = fresh.get(lead.external_id)?.note;
    return body ? [{ tenant_id: tenant, lead_id: lead.id, body }] : [];
  });
  if (notes.length) await backend("/rest/v1/notes", token, { method: "POST", body: JSON.stringify(notes) });
  return added.length;
}

// Pulls the assigned agent's calls from OmniDimension. Any member may trigger it; the key stays on the server.
export async function POST(request: Request) {
  try {
    const { token } = await session();
    const body = await input(request);
    const tenant = String(body.workspace);
    const role = await membership(token, tenant);
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) throw new HttpError(503, "Set SUPABASE_SERVICE_ROLE_KEY on the server to sync calls.");
    const service = <T>(path: string, init?: RequestInit) => backend<T>(path, undefined, init, true);
    const [[integration], [agent]] = await Promise.all([
      service<{ credential: string; provider_timezone: string; last_sync: string | null }[]>(
        `/rest/v1/integrations?tenant_id=eq.${tenant}&select=credential,provider_timezone,last_sync`),
      service<{ provider_id: string }[]>(`/rest/v1/agents?tenant_id=eq.${tenant}&enabled=eq.true&select=provider_id`),
    ]);
    if (!integration || !agent) return json({ skipped: true, calls: 0, leads: 0 });
    const age = integration.last_sync ? Date.now() - Date.parse(integration.last_sync) : Infinity;
    const force = body.force === true;
    if (!force && age < 120_000) return json({ skipped: true, calls: 0, leads: 0 });
    const key = unseal(integration.credential, tenant);
    // The first or a forced sync reads the history; routine refreshes only need the newest pages.
    const pages = force || !integration.last_sync ? 20 : 2;
    let calls = 0, leads = 0;
    for (let page = 1; page <= pages; page++) {
      const { rows, total, capped } = await providerPage(
        `/calls/logs?agentid=${agent.provider_id}&pageno=${page}&pagesize=50&include_details=true`, key, "call_log_data");
      const records = new Map<string, ReturnType<typeof normalize>>();
      for (const row of rows) {
        const id = providerId(row.id);
        if (!id || row.is_simulation === true || (row.bot_id != null && providerId(row.bot_id) !== agent.provider_id)) continue;
        records.set(id, normalize(row));
      }
      // Leads go in first so the database can link telephone calls to them by number.
      if (role === "owner" || role === "manager") {
        leads += await addLeads(token, tenant, [...records.values()].flatMap(call => leadFrom(call, integration.provider_timezone) || []));
      }
      calls += await service<number>("/rest/v1/rpc/sync_calls", {
        method: "POST", body: JSON.stringify({ workspace: tenant, agent: agent.provider_id, records: [...records.values()] }),
      });
      if (rows.length < 50 || (total !== null && !capped && page * 50 >= total)) break;
    }
    return json({ skipped: false, calls, leads });
  } catch (error) { return report(error); }
}
