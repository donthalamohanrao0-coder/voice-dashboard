import { randomUUID } from "node:crypto";
import { backend, HttpError, input, json, platformAdmin, report, seal, unseal, uuid } from "../../../lib/server";
import { callRows } from "../../../lib/calls";
import { label, provider, providerId } from "../../../lib/omnidim";

type Settings = { credential: string; provider_timezone: string };
type Account = { id: string; name: string; users: { id: string; email: string }[] };
// The master provider key is bound to this context; each sub-account gets its own re-encrypted copy.
const PLATFORM = "platform";

const rpc = <T>(token: string, name: string, args: object = {}) =>
  backend<T>(`/rest/v1/rpc/${name}`, token, { method: "POST", body: JSON.stringify(args) });
const accounts = (token: string, days: number) => rpc<Account[]>(token, "admin_accounts",
  { date_start: new Date(Date.now() - days * 86400000).toISOString(), date_end: new Date().toISOString() });
async function settings(token: string) {
  const [row] = await backend<Settings[]>("/rest/v1/platform_settings?select=credential,provider_timezone", token);
  return row ? { key: unseal(row.credential, PLATFORM), zone: row.provider_timezone } : null;
}
async function providerAgents(key: string) {
  const found: { id: string; name: string }[] = [];
  for (let page = 1; page <= 10; page++) {
    const rows = await provider(`/agents?pageno=${page}&pagesize=100`, key, "bots");
    for (const row of rows) {
      const id = providerId(row.id);
      if (id) found.push({ id, name: label(row.name) || `Agent ${id}` });
    }
    if (rows.length < 100) break;
  }
  return found;
}
async function chosenAgent(token: string, value: unknown) {
  const config = await settings(token);
  if (!config) throw new HttpError(409, "Connect OmniDimension in Admin settings first.");
  const agent = (await providerAgents(config.key)).find(item => item.id === providerId(value));
  if (!agent) throw new HttpError(400, "Choose a voice agent from your OmniDimension account.");
  return { agent, config };
}
function credentials(email: unknown, password: unknown) {
  const address = label(email)?.toLowerCase();
  if (!address || address.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new HttpError(400, "Enter a valid email.");
  if (typeof password !== "string" || password.length < 10 || password.length > 72) {
    throw new HttpError(400, "Use a password of 10 to 72 characters.");
  }
  return { email: address, password };
}
function requireServiceKey() {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) throw new HttpError(503, "Set SUPABASE_SERVICE_ROLE_KEY on the server to manage logins.");
}
async function withNewUser(login: { email: string; password: string }, use: (id: string) => Promise<unknown>) {
  requireServiceKey();
  const user = await backend<{ id: string }>("/auth/v1/admin/users", undefined,
    { method: "POST", body: JSON.stringify({ ...login, email_confirm: true }) }, true);
  try { await use(user.id); }
  catch (error) {
    await backend(`/auth/v1/admin/users/${user.id}`, undefined, { method: "DELETE" }, true).catch(() => {});
    throw error;
  }
}

export async function GET(request: Request) {
  try {
    const { token } = await platformAdmin();
    const query = new URL(request.url).searchParams;
    if (query.has("agents")) {
      const config = await settings(token);
      return json(config ? await providerAgents(config.key) : []);
    }
    const days = Math.min(365, Math.max(1, Number(query.get("days")) || 30));
    const [list, calls, config] = await Promise.all([accounts(token, days), callRows(token, days, "tenant_id,outcome,duration"),
      backend<{ provider_timezone: string }[]>("/rest/v1/platform_settings?select=provider_timezone", token)]);
    // Count every channel, not only telephone calls.
    const totals = list.map(account => {
      const own = calls.filter(call => call.tenant_id === account.id);
      return { ...account, calls: own.length, completed: own.filter(call => call.outcome === "completed").length,
        seconds: own.reduce((sum, call) => sum + (Number(call.duration) || 0), 0) };
    });
    return json({ accounts: totals, connected: Boolean(config[0]), providerTimezone: config[0]?.provider_timezone,
      canManageLogins: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY) });
  } catch (error) { return report(error); }
}

export async function POST(request: Request) {
  try {
    const { token } = await platformAdmin();
    const body = await input(request);
    if (body.action === "connect") {
      const key = label(body.key) || process.env.OMNI_API_KEY || process.env.OMNI_APIKEY;
      const zone = label(body.timezone);
      if (!key || key.length > 4096 || !zone) throw new HttpError(400, "Enter an API key and the provider account timezone.");
      try { new Intl.DateTimeFormat("en", { timeZone: zone }); } catch { throw new HttpError(400, "Use an IANA timezone such as Asia/Kolkata."); }
      await provider("/agents?pageno=1&pagesize=1", key, "bots");
      await backend("/rest/v1/platform_settings?on_conflict=id", token, {
        method: "POST", headers: { Prefer: "resolution=merge-duplicates" },
        body: JSON.stringify({ id: true, credential: seal(key, PLATFORM), provider_timezone: zone }),
      });
      for (const account of await accounts(token, 1)) {
        await rpc(token, "admin_set_credential", { workspace: account.id, secret: seal(key, account.id), zone });
      }
    } else if (body.action === "create") {
      const name = label(body.name);
      const timezone = label(body.timezone);
      const currency = label(body.currency)?.toUpperCase();
      if (!name || name.length > 120 || !timezone || !currency || !/^[A-Z]{3}$/.test(currency)) {
        throw new HttpError(400, "Enter a name, timezone and three letter currency code.");
      }
      const login = credentials(body.email, body.password);
      const { agent, config } = await chosenAgent(token, body.agent);
      const workspace = randomUUID();
      await withNewUser(login, member => rpc(token, "admin_create_subaccount", {
        workspace, workspace_name: name, zone: timezone, money: currency, member,
        agent: agent.id, agent_name: agent.name, secret: seal(config.key, workspace), provider_zone: config.zone,
      }));
      return json({ id: workspace }, 201);
    } else {
      const workspace = String(body.workspace);
      if (!uuid.test(workspace)) throw new HttpError(400, "Choose a sub-account.");
      const account = (await accounts(token, 1)).find(item => item.id === workspace);
      if (!account) throw new HttpError(404, "Sub-account unavailable.");
      if (body.action === "assign") {
        const { agent, config } = await chosenAgent(token, body.agent);
        await rpc(token, "admin_assign_agent", { workspace, agent: agent.id, agent_name: agent.name,
          secret: seal(config.key, workspace), zone: config.zone });
      } else if (body.action === "status" && ["active","suspended"].includes(String(body.status))) {
        await rpc(token, "admin_set_status", { workspace, new_status: body.status });
      } else if (body.action === "addUser") {
        const role = String(body.role);
        if (!["manager","sales","viewer"].includes(role)) throw new HttpError(400, "Choose a valid role.");
        await withNewUser(credentials(body.email, body.password),
          member => rpc(token, "admin_add_member", { workspace, member, new_role: role }));
      } else if (body.action === "password") {
        const user = account.users.find(item => item.id === body.member);
        if (!user) throw new HttpError(404, "Login unavailable.");
        requireServiceKey();
        const { password } = credentials(user.email, body.password);
        await backend(`/auth/v1/admin/users/${user.id}`, undefined, { method: "PUT", body: JSON.stringify({ password }) }, true);
      } else throw new HttpError(400, "Invalid admin action.");
    }
    return json({ ok: true });
  } catch (error) { return report(error); }
}
