import { backend, HttpError, json, membership, report, session, unseal } from "../../../lib/server";
import { callRows } from "../../../lib/calls";
import { providerId, providerPage } from "../../../lib/omnidim";

type Metric = { latency: number | null; cost: number | null };
const metricCache = new Map<string, { until: number; data: Map<string, Metric> }>();
// Response speed and cost are not stored locally, so they are read from OmniDimension and kept for two minutes.
async function metrics(tenant: string) {
  const hit = metricCache.get(tenant);
  if (hit && hit.until > Date.now()) return hit.data;
  const service = <T>(path: string) => backend<T>(path, undefined, undefined, true);
  const [[integration], [agent]] = await Promise.all([
    service<{ credential: string }[]>(`/rest/v1/integrations?tenant_id=eq.${tenant}&select=credential`),
    service<{ provider_id: string }[]>(`/rest/v1/agents?tenant_id=eq.${tenant}&enabled=eq.true&select=provider_id`),
  ]);
  const data = new Map<string, Metric>();
  if (integration && agent) {
    const key = unseal(integration.credential, tenant);
    for (let page = 1; page <= 5; page++) {
      const { rows } = await providerPage(`/calls/logs?agentid=${agent.provider_id}&pageno=${page}&pagesize=100&include_details=false`, key, "call_log_data");
      for (const row of rows) {
        const id = providerId(row.id);
        if (id) data.set(id, { latency: typeof row.p50_latency === "number" && row.p50_latency > 0 ? row.p50_latency : null,
          cost: typeof row.call_cost === "number" ? row.call_cost : null });
      }
      if (rows.length < 100) break;
    }
  }
  metricCache.set(tenant, { until: Date.now() + 120_000, data });
  return data;
}

type Call = Record<string, unknown>;
function summary(rows: Call[]) {
  const timed = rows.filter(row => Number(row.duration) > 0);
  const seconds = timed.reduce((sum, row) => sum + Number(row.duration), 0);
  return { total: rows.length, completed: rows.filter(row => row.outcome === "completed").length, seconds,
    average: timed.length ? Math.round(seconds / timed.length) : null,
    positive: rows.length ? Math.round(rows.filter(row => /positive/i.test(String(row.sentiment))).length / rows.length * 100) : null };
}

export async function GET(request: Request) {
  try {
    const { token } = await session();
    const query = new URL(request.url).searchParams;
    const tenant = query.get("workspace") || "";
    const role = await membership(token, tenant);
    const days = Math.min(365, Math.max(1, Number(query.get("days")) || 90));
    const [all, [workspace], provided] = await Promise.all([
      callRows(token, days * 2, "id,provider_id,direction,channel,outcome,duration,sentiment,started_at,hangup_reason,from_number,to_number,recording_ready,interest:extracted->>interest_level,caller:extracted->>caller_name",
        { tenant_id: `eq.${tenant}` }),
      backend<{ timezone: string }[]>(`/rest/v1/workspaces?id=eq.${tenant}&select=timezone`, token),
      process.env.SUPABASE_SERVICE_ROLE_KEY ? metrics(tenant).catch(() => null) : null,
    ]);
    if (!workspace) throw new HttpError(404, "Workspace unavailable.");
    const since = Date.now() - days * 86400000;
    const rows = all.filter(row => Date.parse(String(row.started_at)) >= since);
    const previous = all.filter(row => Date.parse(String(row.started_at)) < since);

    const local = new Intl.DateTimeFormat("en-CA", { timeZone: workspace.timezone, year: "numeric", month: "2-digit",
      day: "2-digit", hour: "2-digit", hourCycle: "h23", weekday: "short" });
    const parts = (row: Call) => Object.fromEntries(local.formatToParts(new Date(String(row.started_at))).map(part => [part.type, part.value]));
    const daily = new Map<string, { calls: number; seconds: number; positive: number; rated: number }>();
    const week = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
    const heat = week.map(() => Array<number>(24).fill(0));
    for (const row of rows) {
      const at = parts(row);
      const key = `${at.year}-${at.month}-${at.day}`;
      const day = daily.get(key) || { calls: 0, seconds: 0, positive: 0, rated: 0 };
      day.calls++; day.seconds += Number(row.duration) || 0;
      if (row.sentiment) day.rated++;
      if (/positive/i.test(String(row.sentiment))) day.positive++;
      daily.set(key, day);
      const weekday = week.indexOf(at.weekday);
      if (weekday >= 0) heat[weekday][Number(at.hour) % 24]++;
    }
    const count = (key: (row: Call) => unknown) => {
      const totals = new Map<string, number>();
      for (const row of rows) {
        const name = String(key(row) || "Unknown");
        totals.set(name, (totals.get(name) || 0) + 1);
      }
      return [...totals].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
    };
    const buckets: [string, number, number][] = [["0–10s",0,10],["10–30s",10,30],["30–60s",30,60],["1–3m",60,180],["3m+",180,Infinity]];
    const known = rows.flatMap(row => provided?.get(String(row.provider_id)) || []);
    const latency = known.flatMap(item => item.latency ?? []);
    const costs = known.flatMap(item => item.cost ?? []);
    return json({
      ...summary(rows), previous: summary(previous),
      daily: [...daily].map(([label, day]) => ({ label, count: day.calls, seconds: day.seconds,
        positive: day.rated ? Math.round(day.positive / day.rated * 100) : 0 })),
      heat, durations: buckets.map(([label, from, to]) => ({ label,
        count: rows.filter(row => typeof row.duration === "number" && row.duration >= from && row.duration < to).length })),
      sentiments: count(row => row.sentiment), channels: count(row => row.channel), endings: count(row => row.hangup_reason),
      interest: count(row => row.interest).filter(item => !/^(unknown|not provided|none|n\/?a|false)$/i.test(item.label)),
      latency: latency.length ? latency.reduce((sum, value) => sum + value, 0) / latency.length : null,
      // Provider spend is the platform owner's business, not the sub-account's.
      cost: role === "owner" && costs.length ? costs.reduce((sum, value) => sum + value, 0) : null,
      recent: rows.slice(0, 6),
    });
  } catch (error) { return report(error); }
}
