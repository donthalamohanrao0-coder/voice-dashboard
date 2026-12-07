import { backend, HttpError, input, json, membership, report, session, uuid } from "../../../lib/server";

export async function GET(request: Request) {
  try {
    const { token } = await session();
    const query = new URL(request.url).searchParams;
    const workspace = query.get("workspace") || "";
    await membership(token, workspace);
    const days = Math.min(365, Math.max(1, Number(query.get("days")) || 90));
    return json(await backend("/rest/v1/rpc/workspace_report", token, { method: "POST", body: JSON.stringify({ workspace,
      date_start: new Date(Date.now() - days * 86400000).toISOString(), date_end: new Date().toISOString() }) }));
  } catch (error) { return report(error); }
}
export async function POST(request: Request) {
  try {
    const { token } = await session();
    const body = await input(request);
    let rpc = "";
    let args: Record<string, unknown> = {};
    const workspace = String(body.workspace);
    await membership(token, workspace);
    if (body.action === "member" && typeof body.member === "string" && uuid.test(body.member) &&
        typeof body.enabled === "boolean" && ["manager","sales","viewer"].includes(String(body.role))) {
      rpc = "update_member";
      args = { workspace, member: body.member, new_role: body.role, enabled: body.enabled };
    } else throw new HttpError(400, "Invalid workspace action.");
    return json(await backend(`/rest/v1/rpc/${rpc}`, token, { method: "POST", body: JSON.stringify(args) }));
  } catch (error) { return report(error); }
}
