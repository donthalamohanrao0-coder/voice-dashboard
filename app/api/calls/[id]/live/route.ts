import { backend, HttpError, json, membership, report, session, unseal, uuid } from "../../../../../lib/server";
import { liveCallDetail, provider, providerId, providerObject } from "../../../../../lib/omnidim";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { token } = await session();
    const tenant = new URL(request.url).searchParams.get("workspace") || "";
    const role = await membership(token,tenant);
    const { id } = await context.params;
    if (!uuid.test(id)) throw new HttpError(404,"Call unavailable.");
    const [stored] = await backend<{ provider_id: string; agent_provider_id: string }[]>(
      `/rest/v1/calls?tenant_id=eq.${tenant}&id=eq.${id}&select=provider_id,agent_provider_id`, token);
    if (!stored || !providerId(stored.provider_id)) throw new HttpError(404,"Call unavailable.");

    // The caller must be able to read this particular call before a server credential can be used.
    const useService = role !== "owner";
    if (useService && !process.env.SUPABASE_SERVICE_ROLE_KEY) {
      throw new HttpError(503,"Live details for team members require the server integration key. Saved call details are still available.");
    }
    const [integration] = await backend<{ credential: string }[]>(
      `/rest/v1/integrations?tenant_id=eq.${tenant}&select=credential`, useService ? undefined : token, undefined, useService);
    if (!integration) throw new HttpError(409,"OmniDimension integration unavailable.");
    const credential = unseal(integration.credential,tenant);
    const path = `/calls/logs/${stored.provider_id}`;
    const [[detail], events] = await Promise.all([
      provider(path,credential,"call_log_data"),
      providerObject(`${path}/events`,credential).catch(() => null),
    ]);
    if (!detail || providerId(detail.id) !== stored.provider_id ||
        (detail.bot_id != null && providerId(detail.bot_id) !== stored.agent_provider_id)) {
      throw new HttpError(404,"OmniDimension did not return the workspace call.");
    }
    const scopedEvents = events && providerId(events.call_id) === stored.provider_id ? events : null;
    return json(liveCallDetail(detail,scopedEvents));
  } catch (error) { return report(error); }
}
