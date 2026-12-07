import { cookies } from "next/headers";
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}
export function report(error: unknown) {
  return error instanceof HttpError ? json({ error: error.message }, error.status)
    : json({ error: "The request could not be completed." }, 502);
}
export async function input(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json") ||
      request.headers.get("sec-fetch-site") === "cross-site") {
    throw new HttpError(400, "Expected a same-site JSON request.");
  }
  const raw = await request.text();
  if (raw.length > 500_000) throw new HttpError(413, "Request is too large.");
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) throw Error();
    return data as Record<string, unknown>;
  } catch { throw new HttpError(400, "Invalid JSON body."); }
}
export async function backend<T>(path: string, token?: string, init?: RequestInit, service = false): Promise<T> {
  const url = process.env.SUPABASE_URL;
  const key = service ? process.env.SUPABASE_SERVICE_ROLE_KEY : process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;
  if (!url || !key) throw new HttpError(503, "Supabase environment variables are missing.");
  const response = await fetch(new URL(path, url), {
    ...init, cache: "no-store", signal: AbortSignal.timeout(12_000),
    headers: { apikey: key, ...(token || service ? { Authorization: `Bearer ${token || key}` } : {}),
      "Content-Type": "application/json", ...init?.headers },
  });
  const raw = await response.text();
  const data = raw ? JSON.parse(raw) : {};
  if (!response.ok) {
    if (response.status === 401) throw new HttpError(401, "Sign in with a valid session.");
    if (data.code === "23P01") throw new HttpError(409, "That resource already has a confirmed appointment in this slot.");
    if (data.code === "P0001" && typeof data.message === "string") throw new HttpError(409, data.message);
    if (data.error_code === "email_exists") throw new HttpError(409, "An account with that email already exists.");
    if (data.error_code === "weak_password") throw new HttpError(400, "Choose a stronger password.");
    if (path.startsWith("/auth/v1/token") && data.error_code === "invalid_credentials") throw new HttpError(400, "Incorrect email or password.");
    if (data.code === "23505") throw new HttpError(409, "A record with that identifier already exists.");
    if (response.status === 403) throw new HttpError(403, "You do not have permission for that action.");
    if (path.startsWith("/auth/") && data.error_code === "email_not_confirmed") throw new HttpError(400, "Confirm your email first.");
    if (response.status === 404) throw new HttpError(503, "Apply the VoiceDesk database migrations to the configured project.");
    throw new HttpError(response.status, "The service did not accept the request. Check the fields and try again.");
  }
  return data as T;
}
type Tokens = { access_token: string; refresh_token: string; expires_in: number };
export async function setSession(request: Request | null, tokens: Tokens) {
  const jar = await cookies();
  const secure = process.env.NODE_ENV === "production" &&
    (!request || request.headers.get("x-forwarded-proto") === "https" || new URL(request.url).protocol === "https:");
  const options = { httpOnly: true, sameSite: "strict" as const, secure, path: "/" };
  jar.set("vd_access", tokens.access_token, { ...options, maxAge: tokens.expires_in });
  jar.set("vd_refresh", tokens.refresh_token, { ...options, maxAge: 30 * 86400 });
}
// A page load makes several API calls; remember a verified token briefly instead of asking Auth each time.
// Row level security still checks the token on every database request.
const verified = new Map<string, { until: number; user: { id: string; email: string } }>();
async function currentUser(token: string) {
  const hit = verified.get(token);
  if (hit && hit.until > Date.now()) return hit.user;
  const user = await backend<{ id: string; email: string }>("/auth/v1/user", token);
  if (verified.size > 500) verified.clear();
  verified.set(token, { until: Date.now() + 60_000, user });
  return user;
}
export function forgetSession(token: string) { verified.delete(token); }
export async function session() {
  const jar = await cookies();
  let token = jar.get("vd_access")?.value;
  const user = (value: string) => currentUser(value);
  if (token) {
    try { return { token, user: await user(token) }; }
    catch (error) { if (!(error instanceof HttpError) || ![401, 403].includes(error.status)) throw error; }
  }
  const refresh = jar.get("vd_refresh")?.value;
  if (!refresh) throw new HttpError(401, "Sign in to continue.");
  let tokens: Tokens;
  try {
    tokens = await backend<Tokens>("/auth/v1/token?grant_type=refresh_token", undefined,
      { method: "POST", body: JSON.stringify({ refresh_token: refresh }) });
  } catch { throw new HttpError(401, "Sign in to continue."); }
  await setSession(null, tokens);
  token = tokens.access_token;
  return { token, user: await user(token) };
}
export async function platformAdmin() {
  const current = await session();
  const admin = await backend<boolean>("/rest/v1/rpc/is_platform_admin", current.token, { method: "POST", body: "{}" });
  if (admin !== true) throw new HttpError(403, "Admin access is required.");
  return current;
}
export async function membership(token: string, workspace: string) {
  if (!uuid.test(workspace)) throw new HttpError(400, "Choose a workspace.");
  const role = await backend<string | null>("/rest/v1/rpc/workspace_role", token, {
    method: "POST", body: JSON.stringify({ workspace }),
  });
  if (!role) throw new HttpError(404, "Workspace unavailable.");
  return role;
}
function encryptionKey() {
  const value = process.env.VOICEDESK_ENCRYPTION_KEY || "";
  if (!/^[0-9a-f]{64}$/i.test(value)) throw new HttpError(503, "Configure VOICEDESK_ENCRYPTION_KEY to connect OmniDimension.");
  return Buffer.from(value, "hex");
}
export function webhookToken(tenant: string) {
  return createHmac("sha256", encryptionKey()).update("omnidimension-webhook:" + tenant).digest("hex");
}
export function seal(value: string, tenant: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAAD(Buffer.from(tenant));
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
}
export function unseal(value: string, tenant: string) {
  const buffer = Buffer.from(value, "base64");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), buffer.subarray(0, 12));
  decipher.setAAD(Buffer.from(tenant));
  decipher.setAuthTag(buffer.subarray(12, 28));
  return Buffer.concat([decipher.update(buffer.subarray(28)), decipher.final()]).toString("utf8");
}
