import { backend, HttpError, membership, report, session, unseal, uuid } from "../../../../../lib/server";
import { provider, providerId } from "../../../../../lib/omnidim";

// Streams a call recording through the server so the provider link and key never reach the browser.
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { token } = await session();
    const tenant = new URL(request.url).searchParams.get("workspace") || "";
    await membership(token, tenant);
    const { id } = await context.params;
    if (!uuid.test(id)) throw new HttpError(404, "Recording unavailable.");
    // The database policy decides whether this user may see the call before the server key is used.
    const [call] = await backend<{ provider_id: string }[]>(`/rest/v1/calls?tenant_id=eq.${tenant}&id=eq.${id}&select=provider_id`, token);
    if (!call || !providerId(call.provider_id)) throw new HttpError(404, "Recording unavailable.");
    const [integration] = await backend<{ credential: string }[]>(
      `/rest/v1/integrations?tenant_id=eq.${tenant}&select=credential`, undefined, undefined, true);
    if (!integration) throw new HttpError(409, "OmniDimension integration unavailable.");
    const key = unseal(integration.credential, tenant);
    const [detail] = await provider(`/calls/logs/${call.provider_id}`, key, "call_log_data");
    const link = detail?.internal_recording_url || detail?.recording_url;
    if (typeof link !== "string" || !link) throw new HttpError(404, "This call has no recording.");
    const url = new URL(link, "https://omnidim.io");
    if (url.protocol !== "https:" || url.hostname !== "omnidim.io") throw new HttpError(502, "Unexpected recording address.");
    const audio = await fetch(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(30_000) });
    const type = audio.headers.get("content-type") || "";
    if (!audio.ok || !type.startsWith("audio/")) throw new HttpError(404, "The recording could not be loaded.");
    return new Response(audio.body, { headers: { "Content-Type": type, "Cache-Control": "private, max-age=300" } });
  } catch (error) { return report(error); }
}
