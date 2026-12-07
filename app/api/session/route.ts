import { cookies } from "next/headers";
import { backend, forgetSession, HttpError, input, json, report, session, setSession } from "../../../lib/server";

export async function GET() {
  try {
    const { token, user } = await session();
    const admin = await backend<boolean>("/rest/v1/rpc/is_platform_admin", token, { method: "POST", body: "{}" });
    return json({ email: user.email, admin: admin === true });
  } catch (error) { return report(error); }
}
export async function POST(request: Request) {
  try {
    const { email, password } = await input(request);
    if (typeof email !== "string" || typeof password !== "string" || email.length > 320 || password.length > 1024) {
      throw new HttpError(400, "Enter a valid email and password.");
    }
    const result = await backend<{ access_token: string; refresh_token: string; expires_in: number }>(
      "/auth/v1/token?grant_type=password", undefined,
      { method: "POST", body: JSON.stringify({ email: email.trim(), password }) });
    await setSession(request, result);
    return json({ ok: true });
  } catch (error) { return report(error); }
}
export async function PATCH(request: Request) {
  try {
    const { token } = await session();
    const { password } = await input(request);
    if (typeof password !== "string" || password.length < 10 || password.length > 72) {
      throw new HttpError(400, "Use a password of 10 to 72 characters.");
    }
    await backend("/auth/v1/user", token, { method: "PUT", body: JSON.stringify({ password }) });
    return json({ ok: true });
  } catch (error) { return report(error); }
}
export async function DELETE() {
  const jar = await cookies();
  const token = jar.get("vd_access")?.value;
  if (token) forgetSession(token);
  if (token) await backend("/auth/v1/logout?scope=local", token, { method: "POST" }).catch(() => {});
  jar.delete("vd_access");
  jar.delete("vd_refresh");
  return json({ ok: true });
}
