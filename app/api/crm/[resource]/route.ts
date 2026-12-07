import { backend, HttpError, input, json, membership, report, session, uuid } from "../../../../lib/server";

const fields: Record<string, string[]> = {
  leads: ["name","phone","email","company","source","external_id","stage","owner_id","score","consent","consent_evidence","archived"],
  tasks: ["lead_id","owner_id","title","due_at","status","notes"],
  appointments: ["lead_id","resource","service","starts_at","ends_at","status"],
  notes: ["lead_id","body"],
};
const readable = new Set([...Object.keys(fields), "calls", "lead_events", "memberships"]);
type Context = { params: Promise<{ resource: string }> };

async function handle(request: Request, context: Context) {
  try {
    const { token, user } = await session();
    const { resource } = await context.params;
    const query = new URL(request.url).searchParams;
    const read = request.method === "GET";
    const body = read ? {} : await input(request);
    if (resource === "workspaces") {
      if (!read) throw new HttpError(405, "Sub-accounts are created by the platform admin.");
      const [list, agents] = await Promise.all([
        backend<{ workspaces: { id: string } | null }[]>("/rest/v1/memberships?select=role,workspaces(id,name,timezone,currency)&user_id=eq." + user.id, token),
        backend<{ tenant_id: string; name: string }[]>("/rest/v1/agents?enabled=eq.true&select=tenant_id,name", token),
      ]);
      return json(list.map(item => ({ ...item, agent: agents.find(agent => agent.tenant_id === item.workspaces?.id)?.name })));
    }
    if (!readable.has(resource)) throw new HttpError(404, "Resource unavailable.");
    const tenant = query.get("workspace") || "";
    const role = await membership(token, tenant);
    const params = new URLSearchParams({ tenant_id: `eq.${tenant}` });
    const id = query.get("id");
    if (id) {
      if (!uuid.test(id)) throw new HttpError(400, "Invalid record identifier.");
      params.set("id", `eq.${id}`);
    }
    if (read) {
      const page = Number(query.get("page") || 1);
      if (!Number.isInteger(page) || page < 1 || page > 10000) throw new HttpError(400, "Invalid page.");
      params.set("limit", "51");
      params.set("offset", String((page - 1) * 50));
      if (resource !== "memberships") params.set("order", resource === "calls" ? "started_at.desc.nullslast,id" : "created_at.desc,id");
      if (resource === "leads" && !id && query.get("archived") !== "true") params.set("archived", "eq.false");
      const lead = query.get("lead");
      if (lead && ["notes","lead_events","calls","tasks","appointments"].includes(resource)) {
        if (!uuid.test(lead)) throw new HttpError(400, "Invalid lead identifier.");
        params.set("lead_id", `eq.${lead}`);
      }
      if (resource === "calls" && !id) {
        params.set("select","id,provider_id,agent_provider_id,lead_id,direction,channel,outcome,duration,started_at,recording_ready,sentiment,from_number,to_number,extracted,summary,transcript");
        const term = query.get("search")?.trim().replace(/[%*,"()\\]/g, "").slice(0, 120);
        if (term) params.set("or", `(transcript.ilike.*${term}*,from_number.ilike.*${term}*,to_number.ilike.*${term}*,summary.ilike.*${term}*)`);
        const sentiment = query.get("sentiment");
        if (sentiment && ["Positive","Neutral","Negative"].includes(sentiment)) params.set("sentiment", `eq.${sentiment}`);
        const direction = query.get("direction");
        const channel = query.get("channel");
        if (direction && ["inbound","outbound"].includes(direction)) params.set("direction", `eq.${direction}`);
        if (channel && ["Call","Web Call","Chat","Widget-Chat","Widget-Call","WhatsApp"].includes(channel)) params.set("channel", `eq.${channel}`);
      }
      if (resource === "leads") {
        const search = query.get("search")?.trim().replace(/[%*,"()\\]/g, "").slice(0, 120);
        if (search) params.set("or", `(name.ilike.*${search}*,phone.ilike.*${search}*,email.ilike.*${search}*,external_id.ilike.*${search}*)`);
      }
      const rows = await backend<unknown[]>(`/rest/v1/${resource}?${params}`, token);
      return json({ rows: rows.slice(0, 50), more: rows.length > 50 });
    }
    if (!fields[resource] || role === "viewer") throw new HttpError(403, "You do not have permission for that action.");
    if (request.method === "PATCH" && !id) throw new HttpError(400, "Select a record to update.");
    const data = Object.fromEntries(fields[resource].filter(key => Object.hasOwn(body, key)).map(key => [key, body[key]]));
    if (typeof data.phone === "string") data.phone = data.phone.replace(/[ ()-]/g, "");
    if (role === "sales" && resource === "tasks" && request.method === "POST") data.owner_id = user.id;
    if (request.method === "POST") data.tenant_id = tenant;
    const rows = await backend<unknown[]>(`/rest/v1/${resource}?${params}`, token, {
      method: request.method, body: JSON.stringify(data), headers: { Prefer: "return=representation" },
    });
    if (!rows.length) throw new HttpError(404, "Record unavailable.");
    return json(rows[0], request.method === "POST" ? 201 : 200);
  } catch (error) { return report(error); }
}
export const GET = handle;
export const POST = handle;
export const PATCH = handle;
