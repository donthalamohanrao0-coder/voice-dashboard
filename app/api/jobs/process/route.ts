import { createHash, timingSafeEqual } from "node:crypto";
import { backend, HttpError, json, report, unseal } from "../../../../lib/server";
import { normalize, postCallPayloads, provider, providerId } from "../../../../lib/omnidim";

type Job = { id: string; tenant_id: string; call_id: string; agent_id: string; attempts: number };
const hash = (secret: string) => createHash("sha256").update(secret).digest();

async function processJob(job: Job) {
  const tenant = job.tenant_id;
  const limit = `id=eq.${job.id}&tenant_id=eq.${tenant}&attempts=eq.${job.attempts}`;
  async function update(data: object) {
    await backend(`/rest/v1/webhook_events?${limit}`, undefined, { method: "PATCH", body: JSON.stringify(data) }, true);
  }
  try {
    const integrations = await backend<{ credential: string }[]>(
      `/rest/v1/integrations?tenant_id=eq.${tenant}&select=credential`, undefined, undefined, true);
    if (!integrations[0] || !providerId(job.call_id) || !providerId(job.agent_id)) throw new HttpError(409, "Integration unavailable.");
    const key = unseal(integrations[0].credential,tenant);
    const [row] = await provider(`/calls/logs/${job.call_id}`,key,"call_log_data");
    if (!row || providerId(row.id) !== job.call_id) throw new HttpError(502, "Call could not be verified.");
    let verifiedAgent = providerId(row.bot_id);
    if (!verifiedAgent) verifiedAgent = postCallPayloads(row).map(payload => providerId(payload.bot_id)).find(Boolean) || null;
    if (!verifiedAgent) {
      // Some call detail responses omit bot_id. Verify membership with the provider's agent filter.
      const recent = await provider(`/calls/logs?agentid=${job.agent_id}&pageno=1&pagesize=50&include_details=false`,
        key,"call_log_data");
      if (recent.some(call => providerId(call.id) === job.call_id &&
          (call.bot_id == null || providerId(call.bot_id) === job.agent_id))) verifiedAgent = job.agent_id;
    }
    if (verifiedAgent !== job.agent_id) throw new HttpError(409, "Provider did not verify the mapped agent.");
    await backend("/rest/v1/rpc/sync_calls", undefined, {
      method: "POST", body: JSON.stringify({ workspace: tenant, agent: job.agent_id, records: [normalize(row)] }),
    }, true);
    await update({ finished_at: new Date().toISOString(), last_error: null });
    return true;
  } catch (error) {
    const failure = error instanceof HttpError ? error.message : "Call processing failed.";
    const retry = job.attempts < 8;
    const wait = Math.min(7200, 30 * 2 ** job.attempts) + Math.floor(Math.random() * 15);
    await update({ last_error: failure, available_at: new Date(Date.now() + wait * 1000).toISOString(),
      finished_at: retry ? null : new Date().toISOString() });
    return false;
  }
}

export async function POST(request: Request) {
  try {
    const secret = process.env.VOICEDESK_WORKER_KEY;
    const authorization = request.headers.get("authorization") || "";
    if (!secret || !timingSafeEqual(hash(authorization),hash("Bearer " + secret))) {
      return json({ error: "Worker unavailable." }, 401);
    }
    const jobs = await backend<Job[]>("/rest/v1/rpc/claim_webhook_events", undefined, { method: "POST", body: "{}" }, true);
    const results = await Promise.all(jobs.map(processJob));
    return json({ claimed: jobs.length, completed: results.filter(Boolean).length });
  } catch (error) { return report(error); }
}
