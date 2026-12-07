import { backend, HttpError, input, json, membership, report, seal, session, unseal, webhookToken } from "../../../lib/server";

import { label, normalize, provider, providerId, providerPage } from "../../../lib/omnidim";
type Integration = { credential: string; provider_timezone: string; last_sync: string | null };

async function handle(request: Request) {
  try {
    const { token } = await session();
    const tenant = new URL(request.url).searchParams.get("workspace") || "";
    const role = await membership(token, tenant);
    if (role !== "owner") throw new HttpError(403, "Workspace ownership is required.");
    const integrations = await backend<Integration[]>(`/rest/v1/integrations?tenant_id=eq.${tenant}&select=credential,provider_timezone,last_sync`, token);
    const integration = integrations[0];
    if (request.method === "GET") return json({ connected: Boolean(integration), lastSync: integration?.last_sync,
      webhookPath: integration && process.env.SUPABASE_SERVICE_ROLE_KEY && process.env.VOICEDESK_WORKER_KEY
        ? `/api/webhooks/omnidim/${tenant}/${webhookToken(tenant)}` : undefined });
    const body = await input(request);
    if (body.action === "connect") {
      if (integration) throw new HttpError(409, "This workspace already has a connected account.");
      const key = label(body.key) || (process.env.OMNI_WORKSPACE_ID === tenant
        ? process.env.OMNI_API_KEY || process.env.OMNI_APIKEY : null);
      const zone = label(body.timezone);
      if (!key || key.length > 4096 || !zone) throw new HttpError(400, "Enter an API key and the provider account timezone.");
      try { new Intl.DateTimeFormat("en", { timeZone: zone }); } catch { throw new HttpError(400, "Use an IANA timezone such as Asia/Kolkata."); }
      const credential = seal(key, tenant);
      await provider("/agents?pageno=1&pagesize=1", key, "bots");
      await backend("/rest/v1/integrations", token, {
        method: "POST", body: JSON.stringify({ tenant_id: tenant, credential, provider_timezone: zone }),
      });
      return json({ connected: true });
    }
    if (!integration) throw new HttpError(409, "Connect OmniDimension first.");
    const key = unseal(integration.credential, tenant);
    if (body.action === "test") {
      const [agents,calls] = await Promise.all([
        providerPage("/agents?pageno=1&pagesize=1",key,"bots"),
        providerPage("/calls/logs?pageno=1&pagesize=1&include_details=false",key,"call_log_data"),
      ]);
      return json({ connected: true, agents: agents.total, calls: calls.total, callsCapped: calls.capped });
    }
    const page = Number(body.page || 1);
    if (!Number.isInteger(page) || page < 1 || page > 10_000) throw new HttpError(400, "Invalid page.");
    if (body.action === "discover") {
      const rows = await provider(`/agents?pageno=${page}&pagesize=50`, key, "bots");
      const agents = rows.flatMap(row => {
        const id = providerId(row.id);
        return id ? [{ tenant_id: tenant, provider_id: id, name: label(row.name) || `Agent ${id}` }] : [];
      });
      if (agents.length) await backend("/rest/v1/agents?on_conflict=tenant_id,provider_id", token, {
        method: "POST", headers: { Prefer: "resolution=ignore-duplicates" }, body: JSON.stringify(agents),
      });
      return json({ count: agents.length, more: rows.length === 50 });
    }
    if (body.action !== "sync") throw new HttpError(400, "Choose an integration action.");
    const agent = providerId(body.agent);
    if (!agent) throw new HttpError(400, "Choose a mapped agent.");
    const available = await backend<unknown[]>(`/rest/v1/agents?tenant_id=eq.${tenant}&provider_id=eq.${agent}&enabled=eq.true&select=id`, token);
    if (!available.length) throw new HttpError(404, "Enabled agent unavailable.");
    const { rows, total, capped } = await providerPage(
      `/calls/logs?agentid=${agent}&pageno=${page}&pagesize=50&include_details=true`, key, "call_log_data");
    const records = new Map();
    for (const row of rows) {
      const id = providerId(row.id);
      if (!id || (row.bot_id != null && providerId(row.bot_id) !== agent)) continue;
      records.set(id, normalize(row));
    }
    const count = await backend("/rest/v1/rpc/sync_calls", token, {
      method: "POST", body: JSON.stringify({ workspace: tenant, agent, records: [...records.values()] }),
    });
    return json({ count, more: rows.length === 50 && (total === null || capped || page * 50 < total), total, capped });
  } catch (error) { return report(error); }
}
export const GET = handle;
export const POST = handle;
