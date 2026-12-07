import { HttpError } from "./server";

export function label(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
export function providerId(value: unknown) {
  return (typeof value === "number" || typeof value === "string") && /^\d{1,20}$/.test(String(value)) ? String(value) : null;
}
function localDate(value: unknown) {
  if (typeof value !== "string") return null;
  const parts = /^(\d\d)\/(\d\d)\/(\d{4}) (\d\d:\d\d:\d\d)$/.exec(value);
  if (!parts) return null;
  const [, month, day, year, time] = parts;
  const iso = `${year}-${month}-${day}T${time}`;
  const parsed = new Date(iso + "Z");
  return Number.isFinite(+parsed) && parsed.toISOString().startsWith(iso) ? iso : null;
}
export async function providerObject(path: string, key: string): Promise<Record<string, unknown>> {
  const response = await fetch("https://omnidim.io/api/v1" + path, {
    headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
    cache: "no-store", signal: AbortSignal.timeout(10_000), redirect: "error",
  });
  if (!response.ok) throw new HttpError([404,429].includes(response.status) ? response.status : 502,
    `OmniDimension returned HTTP ${response.status}.`);
  const body = await response.json();
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(502, "Unexpected OmniDimension response.");
  return body;
}
export async function providerPage(path: string, key: string, collection: string) {
  const body = await providerObject(path, key);
  const rows = body[collection];
  if (!Array.isArray(rows) || rows.some(row => !row || typeof row !== "object" || Array.isArray(row))) {
    throw new HttpError(502, "Unexpected OmniDimension response.");
  }
  const total = typeof body.total_records === "number" && Number.isSafeInteger(body.total_records) && body.total_records >= 0
    ? body.total_records : null;
  return { rows: rows as Record<string, unknown>[], total, capped: body.total_capped === true };
}
export async function provider(path: string, key: string, collection: string) {
  return (await providerPage(path, key, collection)).rows;
}

type PostCallPayload = { call_id?: unknown; bot_id?: unknown; call_report?: Record<string, unknown> };

export function postCallPayloads(row: Record<string, unknown>): PostCallPayload[] {
  const actions = row.post_call_actions as { call_recording_webhook_ids?: { payload?: unknown }[] } | undefined;
  const records = actions?.call_recording_webhook_ids;
  if (!Array.isArray(records)) return [];
  const call = providerId(row.id);
  return records.flatMap(record => {
    if (typeof record?.payload !== "string") return [];
    try {
      const payload = JSON.parse(record.payload) as PostCallPayload | null;
      return call && payload && providerId(payload.call_id) === call ? [payload] : [];
    } catch { return []; }
  });
}

export function normalize(row: Record<string, unknown>) {
  const request = row.call_request_id as { id?: unknown } | undefined;
  const report = postCallPayloads(row).find(payload => payload.call_report)?.call_report;
  return {
    provider_id: providerId(row.id), direction: label(row.call_direction), channel: label(row.channel_type),
    outcome: label(row.call_status), duration: typeof row.call_duration_in_seconds === "number" && row.call_duration_in_seconds >= 0
      ? Math.round(row.call_duration_in_seconds) : null,
    local_started_at: localDate(row.time_of_call), from_number: label(row.from_number), to_number: label(row.to_number),
    summary: label(row.summary) || label(row.call_summary) || label(report?.summary),
    sentiment: label(row.sentiment_score) || label(report?.sentiment),
    transcript: (label(row.call_conversation) || label(report?.full_conversation))?.replace(/<br\s*\/?>/gi, "\n"),
    hangup_reason: label(row.hangup_reason), request_id: providerId(request?.id) || providerId(row.call_request_id),
    recording_ready: Boolean(label(row.recording_url) || label(report?.recording_url)),
    extracted: row.extracted_variables || report?.extracted_variables || null,
  };
}

function pick(row: unknown, names: string[]) {
  if (!row || typeof row !== "object" || Array.isArray(row)) return null;
  const record = row as Record<string, unknown>;
  return Object.fromEntries(names.filter(key => record[key] != null && record[key] !== "").map(key => [key, record[key]]));
}
const transferFields = ["status","answered_by","talk_seconds","fail_reason","numbers","dialed","backups_dialed","attempts"];

export function liveCallDetail(row: Record<string, unknown>, events: Record<string, unknown> | null) {
  const normalized = normalize(row);
  return {
    call: { ...normalized, recording_available_at: label(row.recording_available_at) },
    diagnostics: pick(row, ["bot_name","organization_branch_name","served_version_number","started_by","call_service",
      "hangup_source","amd_detected","amd_answered_by","amd_duration","is_voicemail","voicemail_type","is_fax","is_simulation",
      "sentiment_analysis_details","has_issue","cqs_score","p50_latency","p99_latency","model_name","asr_service","tts_service",
      "prompt_tokens","completion_tokens","total_tokens","total_tts_speaking_seconds","call_cost","telephony_cost","voiceai_cost"]),
    transfer: pick(events?.transfer || row.transfer, transferFields),
    interactions: Array.isArray(row.interactions) ? row.interactions.map(turn => pick(turn,
      ["interaction_sequence","user_query","bot_response","time_of_call","llm2_time","asr_time","tts_time","total_response_time"])).filter(Boolean) : [],
    events: events ? {
      ...pick(events, ["answered_by","amd_detected","end_reason","duration_s","voicemail_detection_on","transfer_attempted",
        "transfer_connected","timeline_available","truncated"]),
      turns: Array.isArray(events.turns) ? events.turns.map(turn => pick(turn,
        ["t_ms","speaker","text","kind","reason","latency_ms","language","tool_name","status"])).filter(Boolean) : [],
    } : null,
  };
}

const blank = /^(n\/?a|none|null|nil|unknown|false|true|-+|not (provided|mentioned|specified|available|given|shared))\.?$/i;
function said(value: unknown) {
  const text = typeof value === "number" ? String(value) : label(value);
  return text && !blank.test(text) ? text : null;
}
function e164(value: unknown, zone: string) {
  let digits = said(value)?.replace(/[ ().-]/g, "");
  // Callers in India usually give a bare ten digit mobile number.
  if (digits && zone === "Asia/Kolkata" && /^[6-9]\d{9}$/.test(digits)) digits = "+91" + digits;
  return digits && /^\+[1-9]\d{7,14}$/.test(digits) ? digits : null;
}
// A caller becomes a lead when the call tells us who they are or how to reach them.
export function leadFrom(call: ReturnType<typeof normalize>, zone: string) {
  const found = (call.extracted && typeof call.extracted === "object" ? call.extracted : {}) as Record<string, unknown>;
  const dialled = call.channel === "Call" ? (call.direction === "inbound" ? call.from_number : call.to_number) : null;
  const phone = e164(found.callback_number, zone) || e164(found.phone_number, zone) || e164(dialled, zone);
  const name = said(found.caller_name);
  if (!call.provider_id || (!name && !phone)) return null;
  const interest = said(found.interest_level)?.toLowerCase() || "";
  const note = [["Reason","request_reason"],["Product interest","product_interest"],["Follow up","requested_follow_up"],
    ["Preferred callback","preferred_callback_time"],["Interest","interest_level"]]
    .flatMap(([title, key]) => said(found[key]) ? [`${title}: ${said(found[key])}`] : []).join("\n");
  return {
    name: (name || phone!).slice(0, 200), phone, external_id: phone || `call:${call.provider_id}`,
    score: /high|hot|strong/.test(interest) ? 80 : /medium|moderate|warm/.test(interest) ? 50 : /low|cold|none|not/.test(interest) ? 20 : null,
    note: note.slice(0, 5000),
  };
}
