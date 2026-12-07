// Makes one account the platform admin. Usage: npm run create:admin -- you@example.com
// Set ADMIN_PASSWORD only when the account does not exist yet.
const [email] = process.argv.slice(2).map(value => value.trim().toLowerCase());
const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key, ADMIN_PASSWORD: password } = process.env;
function fail(message) { console.error(message); process.exit(1); }
if (!url || !key) fail("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first.");
if (!email) fail("Usage: npm run create:admin -- you@example.com");

async function call(path, method = "GET", body, headers) {
  const response = await fetch(new URL(path, url), { method, body: body && JSON.stringify(body),
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...headers } });
  const raw = await response.text();
  if (!response.ok) fail(`${method} ${path.split("?")[0]} failed (${response.status}): ${raw}`);
  return raw ? JSON.parse(raw) : null;
}

let user;
for (let page = 1; !user; page++) {
  const { users } = await call(`/auth/v1/admin/users?page=${page}&per_page=200`);
  user = users.find(item => item.email?.toLowerCase() === email);
  if (users.length < 200) break;
}
const [current] = await call("/rest/v1/platform_admins?select=user_id");
if (current && current.user_id !== user?.id) fail("A different platform admin already exists.");
if (!user) {
  if (!password || password.length < 10) fail("Set ADMIN_PASSWORD (10+ characters) to create this account.");
  user = await call("/auth/v1/admin/users", "POST", { email, password, email_confirm: true });
}
if (!current) await call("/rest/v1/platform_admins", "POST", { user_id: user.id });

// Existing workspaces become sub-accounts owned by the admin.
const workspaces = await call("/rest/v1/workspaces?select=id");
if (workspaces.length) await call("/rest/v1/memberships?on_conflict=tenant_id,user_id", "POST",
  workspaces.map(row => ({ tenant_id: row.id, user_id: user.id, role: "owner", active: true })),
  { Prefer: "resolution=merge-duplicates" });
console.log(`${email} is the platform admin.`);
