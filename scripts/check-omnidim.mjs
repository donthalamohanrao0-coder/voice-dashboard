import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { setTimeout } from "node:timers/promises";

const key = process.env.OMNI_API_KEY || process.env.OMNI_APIKEY;
assert.ok(key, "Set OMNI_API_KEY or OMNI_APIKEY before running this read-only check.");
const tenant = randomUUID();
const id = randomUUID();
const access = randomBytes(32).toString("hex");

async function provider(path) {
  const response = await fetch("https://omnidim.io/api/v1" + path, {
    headers: { Authorization: "Bearer " + key }, signal: AbortSignal.timeout(12_000),
  });
  assert.equal(response.status, 200, `OmniDimension failed at ${path.split("?")[0].replace(/\/\d+/g,"/:id")}`);
  return response.json();
}
const [agents, log] = await Promise.all([
  provider("/agents?pageno=1&pagesize=50"),
  provider("/calls/logs?pageno=1&pagesize=20&include_details=false"),
]);
const byName = new Map(agents.bots.map(agent => [agent.name, agent.id]));
const call = log.call_log_data.find(item => byName.has(item.bot_name));
assert.ok(call, "No sample call could be matched to a listed provider agent.");
const agentId = String(byName.get(call.bot_name));
const filtered = await provider(`/calls/logs?agentid=${agentId}&pageno=1&pagesize=50&include_details=false`);
assert.ok(filtered.call_log_data.some(item => item.id === call.id), "The sampled call was missing from its agent's call logs.");
assert.ok(filtered.call_log_data.every(item => item.bot_name === call.bot_name), "Agent-filtered logs returned a different agent label.");

let integration;
const database = createServer(async (request, response) => {
  const { pathname } = new URL(request.url, "http://localhost");
  const reply = (status, body) => {
    response.writeHead(status,{ "Content-Type": "application/json" });
    response.end(body === undefined ? undefined : JSON.stringify(body));
  };
  if (request.headers.authorization !== `Bearer ${access}`) return reply(401,{});
  if (pathname === "/auth/v1/user") return reply(200,{ id: randomUUID(), email: "fixture@example.invalid" });
  if (pathname === "/rest/v1/rpc/workspace_role") return reply(200,"owner");
  if (pathname === "/rest/v1/integrations") {
    if (request.method === "POST") {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      integration = JSON.parse(Buffer.concat(chunks).toString());
      return reply(201);
    }
    return reply(200,integration ? [integration] : []);
  }
  if (pathname === "/rest/v1/calls") return reply(200,[{ provider_id: String(call.id), agent_provider_id: agentId }]);
  return reply(404,{});
});
function listen(server) {
  return new Promise((resolve,reject) => {
    server.once("error",reject);
    server.listen(0,"127.0.0.1",() => resolve(server.address().port));
  });
}
const databasePort = await listen(database);
const probe = createServer();
const port = await listen(probe);
await new Promise(resolve => probe.close(resolve));
const child = spawn(process.execPath,["node_modules/next/dist/bin/next","start","--hostname","127.0.0.1","--port",String(port)],{
  env: { ...process.env, SUPABASE_URL: `http://127.0.0.1:${databasePort}`, SUPABASE_PUBLISHABLE_KEY: "fixture",
    OMNI_WORKSPACE_ID: tenant, VOICEDESK_ENCRYPTION_KEY: randomBytes(32).toString("hex") },
  stdio: "ignore",
});
const origin = `http://127.0.0.1:${port}`;
try {
  for (let attempt=0; attempt<50; attempt++) {
    try { await fetch(origin,{ signal: AbortSignal.timeout(1000) }); break; }
    catch { if (attempt === 49) throw new Error("The local Next.js server did not start."); await setTimeout(100); }
  }
  const settings = `${origin}/api/integration?workspace=${tenant}`;
  const headers = { "Content-Type": "application/json", cookie: `vd_access=${access}` };
  const connected = await fetch(settings,{ method: "POST", headers, body: JSON.stringify({ action:"connect", timezone:"UTC" }) });
  assert.equal(connected.status,200,"Authenticated integration setup");
  assert.ok(integration.credential && integration.credential !== key,"Provider key stored as ciphertext");
  const checked = await fetch(settings,{ method:"POST",headers,body:JSON.stringify({ action:"test" }) });
  assert.equal(checked.status,200,"Connected account API test");
  const url = `${origin}/api/calls/${id}/live?workspace=${tenant}`;
  assert.equal((await fetch(url)).status,401,"Unauthenticated details request");
  const detail = await fetch(url,{ headers, signal: AbortSignal.timeout(15_000) });
  assert.equal(detail.status,200,"Authenticated live call detail request");
  const payload = await detail.json();
  assert.equal(payload.call.provider_id,String(call.id),"Live details match the scoped call");
  assert.ok(Array.isArray(payload.events?.turns),"Live event turns are available");
  assert.ok(!JSON.stringify(payload).includes(key),"No key in the details response");
  assert.ok(!Object.hasOwn(payload.call,"recording_url"),"No recording URL is returned");
  console.log("Passed: agent scope, encrypted connection, account check, anonymous denial, live detail and event turns.");
} finally {
  child.kill();
  database.close();
}
