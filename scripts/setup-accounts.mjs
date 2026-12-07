// Resets the admin password, creates (or resets) one sub-account per voice agent and prints the logins.
// Run it yourself with the app running: npm run setup:accounts
import { randomBytes } from "node:crypto";

const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key } = process.env;
const app = process.env.APP_URL || "http://localhost:3001";
function fail(message) { console.error(message); process.exit(1); }
if (!url || !key) fail("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first.");
const newPassword = () => randomBytes(12).toString("base64url");

async function supabase(path, method = "GET", body) {
  const response = await fetch(new URL(path, url), { method, body: body && JSON.stringify(body),
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" } });
  if (!response.ok) fail(`Supabase ${method} ${path.split("?")[0]} failed (${response.status}).`);
  return response.json();
}
let cookie = "";
async function api(path, method = "GET", body) {
  const response = await fetch(app + path, { method, body: body && JSON.stringify(body),
    headers: { "Content-Type": "application/json", cookie } });
  const cookies = response.headers.getSetCookie().map(value => value.split(";")[0]);
  if (cookies.length) cookie = cookies.join("; ");
  const data = await response.json().catch(() => fail(`${app} is not running the current app.`));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data;
}

await fetch(app + "/api/session").catch(() => fail(`Start the app first: npm run dev -- -p 3001`));
const [admin] = await supabase("/rest/v1/platform_admins?select=user_id");
if (!admin) fail("Create the admin first: npm run create:admin -- you@example.com");
const { email } = await supabase(`/auth/v1/admin/users/${admin.user_id}`);
const adminPassword = newPassword();
await supabase(`/auth/v1/admin/users/${admin.user_id}`, "PUT", { password: adminPassword });
// Printed straight away so the new admin password is not lost if a later step fails.
console.log(`\nApp:   ${app}\nAdmin: ${email}  password: ${adminPassword}\n`);

await api("/api/session", "POST", { email, password: adminPassword });
let { accounts, connected, providerTimezone } = await api("/api/admin");
if (!connected) await api("/api/admin", "POST", { action: "connect", timezone: providerTimezone || "Asia/Kolkata" });
const agents = await api("/api/admin?agents=1");
const [name, domain] = email.split("@");

for (const agent of agents.slice(0, 2)) {
  const business = agent.name.replace(/\s+(Company\s+)?Receptionist$/i, "");
  const login = `${name}+${business.toLowerCase().replace(/[^a-z0-9]+/g, "")}@${domain}`;
  const password = newPassword();
  try {
    ({ accounts } = await api("/api/admin"));
    const existing = accounts.find(account => account.agent_id === agent.id);
    const user = existing?.users[0];
    if (user) await api("/api/admin", "POST", { action: "password", workspace: existing.id, member: user.id, password });
    else if (existing) await api("/api/admin", "POST", { action: "addUser", workspace: existing.id, email: login, password, role: "manager" });
    else await api("/api/admin", "POST", { action: "create", name: business, email: login, password,
      timezone: "Asia/Kolkata", currency: "INR", agent: agent.id });
    console.log(`${existing?.name || business} (${agent.name}): ${user?.email || login}  password: ${password}`);
  } catch (error) {
    console.error(`${business}: ${error.message}`);
    process.exitCode = 1;
  }
}
console.log("\nSave these now. They are not stored anywhere readable.");
