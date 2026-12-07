import { backend, json, membership, report, session, unseal } from "../../../lib/server";
import { callRows } from "../../../lib/calls";
import { label, provider, providerId } from "../../../lib/omnidim";

const text = (value: unknown) => Array.isArray(value) ? value.map(label).filter(Boolean).join(", ") || null : label(value);

// The admin sees every agent on the OmniDimension account; a sub-account sees only its assigned agent.
export async function GET(request: Request) {
  try {
    const { token } = await session();
    const tenant = new URL(request.url).searchParams.get("workspace") || "";
    const admin = await backend<boolean>("/rest/v1/rpc/is_platform_admin", token, { method: "POST", body: "{}" }) === true;
    let key = "", only: string | undefined;
    if (admin) {
      const [settings] = await backend<{ credential: string }[]>("/rest/v1/platform_settings?select=credential", token);
      if (!settings) return json([]);
      key = unseal(settings.credential, "platform");
    } else {
      await membership(token, tenant);
      const [[integration], [agent]] = await Promise.all([
        backend<{ credential: string }[]>(`/rest/v1/integrations?tenant_id=eq.${tenant}&select=credential`, undefined, undefined, true),
        backend<{ provider_id: string }[]>(`/rest/v1/agents?tenant_id=eq.${tenant}&enabled=eq.true&select=provider_id`, token),
      ]);
      if (!integration || !agent) return json([]);
      key = unseal(integration.credential, tenant);
      only = agent.provider_id;
    }
    const [rows, assigned, workspaces, calls] = await Promise.all([
      provider("/agents?pageno=1&pagesize=100", key, "bots"),
      backend<{ tenant_id: string; provider_id: string }[]>("/rest/v1/agents?enabled=eq.true&select=tenant_id,provider_id", token),
      backend<{ id: string; name: string }[]>("/rest/v1/workspaces?select=id,name", token),
      callRows(token, 365, "agent_provider_id,outcome,duration", only ? { tenant_id: `eq.${tenant}` } : {}),
    ]);
    return json(rows.flatMap(row => {
      const id = providerId(row.id);
      if (!id || (!admin && id !== only)) return [];
      const own = calls.filter(call => call.agent_provider_id === id);
      const owner = assigned.find(item => item.provider_id === id)?.tenant_id;
      return [{
        id, name: label(row.name) || `Agent ${id}`, type: text(row.bot_call_type), language: text(row.language) || text(row.english_voice_accent),
        voice: text(row.voice_name) || text(row.voice), voiceProvider: text(row.voice_provider), model: text(row.llm_service),
        account: workspaces.find(item => item.id === owner)?.name || null, calls: own.length,
        completed: own.filter(call => call.outcome === "completed").length,
        seconds: own.reduce((sum, call) => sum + (Number(call.duration) || 0), 0),
      }];
    }));
  } catch (error) { return report(error); }
}
