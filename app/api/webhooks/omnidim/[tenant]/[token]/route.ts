import { createHash, timingSafeEqual } from "node:crypto";
import { backend, input, json, report, seal, uuid, webhookToken } from "../../../../../../lib/server";
import { providerId } from "../../../../../../lib/omnidim";

export async function POST(request: Request, context: { params: Promise<{ tenant: string; token: string }> }) {
  try {
    const { tenant, token } = await context.params;
    if (!uuid.test(tenant) || !/^[a-f0-9]{64}$/.test(token) ||
        !timingSafeEqual(Buffer.from(token), Buffer.from(webhookToken(tenant)))) {
      return json({ error: "Endpoint unavailable." }, 404);
    }
    const body = await input(request);
    const call = providerId(body.call_id);
    const agent = providerId(body.bot_id);
    if (!call || !agent) return json({ error: "Invalid provider identifiers." }, 400);
    const scope = await backend<unknown[]>(
      `/rest/v1/workspaces?id=eq.${tenant}&status=eq.active&select=id`, undefined, undefined, true);
    const agents = await backend<unknown[]>(
      `/rest/v1/agents?tenant_id=eq.${tenant}&provider_id=eq.${agent}&enabled=eq.true&select=id`, undefined, undefined, true);
    if (!scope.length || !agents.length) return json({ error: "Endpoint unavailable." }, 404);
    const payload = JSON.stringify(body);
    const fingerprint = createHash("sha256").update(payload).digest("hex");
    await backend("/rest/v1/webhook_events?on_conflict=tenant_id,fingerprint", undefined, {
      method: "POST", headers: { Prefer: "resolution=ignore-duplicates" },
      body: JSON.stringify({ tenant_id: tenant, fingerprint, call_id: call, agent_id: agent, encrypted_payload: seal(payload,tenant) }),
    }, true);
    return json({ queued: true }, 202);
  } catch (error) { return report(error); }
}
