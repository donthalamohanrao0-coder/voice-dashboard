"use client";

import { useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowDownRight, ArrowUpRight, Bot, Clock, Gauge, MessageSquare, Mic, PhoneCall, Smile, Timer, Wallet } from "lucide-react";
import { CallDrawer, callerName, Sentiment } from "./call-detail";
import { display, label, Panel, talkTime, useData, value, type Member, type Row } from "./shared";

export const ranges = [7, 30, 90, 365];
export function RangePicker({ days, choose }: { days: number; choose: (days: number) => void }) {
  return <div className="segmented" role="group" aria-label="Date range">{ranges.map(option =>
    <button key={option} aria-pressed={days === option} onClick={() => choose(option)}>{option === 365 ? "1y" : `${option}d`}</button>)}</div>;
}
type Summary = { total: number; completed: number; seconds: number; average: number | null; positive: number | null };
export type Insights = Summary & {
  previous: Summary; daily: { label: string; count: number; seconds: number; positive: number }[]; heat: number[][];
  durations: Row[]; sentiments: Row[]; channels: Row[]; endings: Row[]; interest: Row[];
  latency: number | null; cost: number | null; recent: Row[];
};
export const Skeletons = () => <div className="stats">{[1,2,3,4].map(n => <div key={n} className="card skeleton"/>)}</div>;

// One entry per calendar day so quiet days show as zero. Long ranges are grouped by week.
function timeline(data: Insights, days: number, timezone: string) {
  const found = new Map(data.daily.map(row => [row.label, row]));
  const format = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
  const all = Array.from({ length: days }, (_, index) => {
    const day = format.format(new Date(Date.now() - (days - 1 - index) * 86400000));
    return { day, calls: found.get(day)?.count || 0, minutes: (found.get(day)?.seconds || 0) / 60 };
  });
  if (days <= 90) return all;
  return Array.from({ length: Math.ceil(all.length / 7) }, (_, week) => {
    const part = all.slice(week * 7, week * 7 + 7);
    return { day: part[0].day, calls: part.reduce((sum, row) => sum + row.calls, 0), minutes: part.reduce((sum, row) => sum + row.minutes, 0) };
  });
}
const shortDay = (day: unknown) => new Date(`${day}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const tooltip = { cursor: { stroke: "var(--muted)", fill: "var(--hover)" },
  contentStyle: { background: "var(--raised)", border: "1px solid var(--line)", borderRadius: 10 },
  labelStyle: { color: "var(--muted)" }, itemStyle: { color: "var(--text)" } };
const axis = { tickLine: false, axisLine: false, stroke: "var(--muted)", fontSize: 11 };

function Kpi({ icon, name, figure, now, before, spark }: {
  icon: React.ReactNode; name: string; figure: string | number; now: number | null; before: number | null; spark?: number[];
}) {
  const change = now != null && before ? Math.round((now - before) / before * 100) : null;
  const top = Math.max(1, ...(spark || []));
  return <div className="card glow stat kpi"><span className="stat-icon">{icon}</span><small>{name}</small><strong>{figure}</strong>
    {change == null ? <em className="flat">No earlier data to compare</em>
      : <em className={change < 0 ? "down" : change ? "" : "flat"}>{change < 0 ? <ArrowDownRight size={13}/> : <ArrowUpRight size={13}/>}
        {Math.abs(change)}% vs previous period</em>}
    {spark && spark.length > 1 && <svg viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={spark.map((item, index) => `${index / (spark.length - 1) * 100},${26 - item / top * 24}`).join(" ")}/></svg>}
  </div>;
}
export function Kpis({ data, days, timezone }: { data: Insights; days: number; timezone: string }) {
  const series = timeline(data, days, timezone);
  return <div className="stats">
    <Kpi icon={<PhoneCall size={18}/>} name="Conversations" figure={data.total} now={data.total} before={data.previous.total} spark={series.map(row => row.calls)}/>
    <Kpi icon={<Clock size={18}/>} name="Talk time" figure={talkTime(data.seconds)} now={data.seconds} before={data.previous.seconds} spark={series.map(row => row.minutes)}/>
    <Kpi icon={<Timer size={18}/>} name="Average length" figure={data.average == null ? "—" : talkTime(data.average)} now={data.average} before={data.previous.average}/>
    <Kpi icon={<Smile size={18}/>} name="Positive sentiment" figure={data.positive == null ? "—" : `${data.positive}%`} now={data.positive} before={data.previous.positive}/>
  </div>;
}
function Bars({ rows }: { rows: Row[] }) {
  const total = rows.reduce((sum, row) => sum + Number(row.count), 0);
  return total ? <ul className="bars">{rows.map(row => {
    const share = Number(row.count) / total * 100;
    return <li key={value(row.label)} title={`${value(row.label)}: ${value(row.count)} (${share.toFixed(1)}%)`}>
      <span>{label(value(row.label))}</span><strong>{value(row.count)} <small>{Math.round(share)}%</small></strong>
      <div><i style={{ width: `${share}%` }}/></div></li>;
  })}</ul> : <p className="muted">No activity in this range.</p>;
}
function Moods({ rows, total }: { rows: Row[]; total: number }) {
  const order = ["Positive","Neutral","Negative","Unknown"];
  const sorted = [...rows].sort((a, b) => order.indexOf(value(a.label)) - order.indexOf(value(b.label)));
  if (!total) return <p className="muted">No activity in this range.</p>;
  return <>
    <div className="stack">{sorted.map(row => <i key={value(row.label)} className={value(row.label).toLowerCase()}
      style={{ flexGrow: Number(row.count) }} title={`${value(row.label)}: ${value(row.count)}`}/>)}</div>
    <ul className="legend">{sorted.map(row => <li key={value(row.label)}><i className={value(row.label).toLowerCase()}/>
      <span>{value(row.label) === "Unknown" ? "Not rated" : value(row.label)}</span><strong>{value(row.count)}</strong>
      <small>{Math.round(Number(row.count) / total * 100)}%</small></li>)}</ul>
  </>;
}
function Heatmap({ heat }: { heat: number[][] }) {
  const top = Math.max(1, ...heat.flat());
  const days = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
  return <div className="heat-scroll"><div className="heat">
    {heat.map((hours, day) => [<span key={days[day]}>{days[day]}</span>, ...hours.map((count, hour) =>
      <i key={`${day}-${hour}`} title={`${days[day]} ${String(hour).padStart(2,"0")}:00 · ${count} conversation${count === 1 ? "" : "s"}`}
        style={count ? { background: `color-mix(in srgb, var(--violet) ${25 + count / top * 75}%, transparent)` } : undefined}/>)])}
    <span/>{Array.from({ length: 24 }, (_, hour) => <small key={hour}>{hour % 3 ? "" : String(hour).padStart(2,"0")}</small>)}
  </div></div>;
}

export function Analytics({ member, version, admin }: { member: Member; version: number; admin: boolean }) {
  const { id, timezone } = member.workspaces;
  const [days, setDays] = useState(90);
  const [metric, setMetric] = useState<"calls" | "minutes">("calls");
  const [open, setOpen] = useState("");
  const { data, error } = useData<Insights>(`/api/insights?workspace=${id}&days=${days}`, version);
  const crm = useData<Row>(`/api/workspace?workspace=${id}&days=${days}`, version);
  return <>
    <div className="card glow hero">
      <span className="orb"><Bot size={26}/></span>
      <div><small>Your AI voice agent</small><h2>{member.agent || "No agent assigned yet"}</h2>
        <p>Calls and chats for the last {days === 365 ? "year" : `${days} days`}</p></div>
      <RangePicker days={days} choose={setDays}/>
    </div>
    {(error || crm.error) && <p className="notice error" role="alert">{error || crm.error}</p>}
    {!data ? !error && <Skeletons/> : <>
      <Kpis data={data} days={days} timezone={timezone}/>
      <div className="grid-main">
        <Panel>
          <div className="row"><h3 className="grow">{metric === "calls" ? "Conversations" : "Talk time (minutes)"} per {days > 90 ? "week" : "day"}</h3>
            <div className="segmented">{(["calls","minutes"] as const).map(key =>
              <button key={key} aria-pressed={metric === key} onClick={() => setMetric(key)}>{key === "calls" ? "Volume" : "Minutes"}</button>)}</div></div>
          <div className="chart"><ResponsiveContainer width="100%" height="100%">
            <AreaChart data={timeline(data, days, timezone)} margin={{ top: 10, right: 8, left: -18, bottom: 0 }}>
              <defs><linearGradient id="fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--violet)" stopOpacity={.45}/><stop offset="100%" stopColor="var(--violet)" stopOpacity={0}/></linearGradient></defs>
              <CartesianGrid vertical={false} stroke="var(--line)"/>
              <XAxis dataKey="day" tickFormatter={shortDay} minTickGap={32} {...axis}/>
              <YAxis allowDecimals={false} {...axis}/>
              <Tooltip {...tooltip} labelFormatter={shortDay} formatter={item => Math.round(Number(item) * 10) / 10}/>
              <Area type="monotoneX" dataKey={metric} name={metric === "calls" ? "Conversations" : "Minutes"} stroke="var(--violet)" strokeWidth={2}
                fill="url(#fill)" activeDot={{ r: 5 }} isAnimationActive={false}/>
            </AreaChart>
          </ResponsiveContainer></div>
        </Panel>
        <Panel><h3>Caller sentiment</h3><Moods rows={data.sentiments} total={data.total}/></Panel>
      </div>
      <div className="grid-main">
        <Panel><h3>Busiest hours</h3><p className="muted">When people talk to your agent ({timezone})</p><Heatmap heat={data.heat}/></Panel>
        <Panel><h3>Channels</h3><Bars rows={data.channels}/></Panel>
      </div>
      <div className="grid-three">
        <Panel><h3>Conversation length</h3>
          <div className="chart short"><ResponsiveContainer width="100%" height="100%">
            <BarChart data={data.durations} margin={{ top: 10, right: 0, left: -28, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--line)"/><XAxis dataKey="label" {...axis}/><YAxis allowDecimals={false} {...axis}/>
              <Tooltip {...tooltip}/><Bar dataKey="count" name="Conversations" fill="var(--violet)" radius={[4,4,0,0]} maxBarSize={34} isAnimationActive={false}/>
            </BarChart>
          </ResponsiveContainer></div></Panel>
        <Panel><h3>How conversations ended</h3><Bars rows={data.endings.map(row => row.label === "Unknown" ? { ...row, label: "Not reported" } : row)}/></Panel>
        <Panel><h3>Agent performance</h3><dl className="scores">
          <div><dt><Gauge size={15}/>Response time</dt><dd>{data.latency == null ? "—" : `${data.latency.toFixed(2)}s`}</dd></div>
          <div><dt><PhoneCall size={15}/>Completion rate</dt><dd>{data.total ? `${Math.round(data.completed / data.total * 100)}%` : "—"}</dd></div>
          <div><dt><MessageSquare size={15}/>New leads</dt><dd>{value(crm.data?.new_leads ?? "—")}</dd></div>
          <div><dt><Smile size={15}/>Qualified leads</dt><dd>{value(crm.data?.qualified ?? "—")}</dd></div>
          {admin && data.cost != null && <div><dt><Wallet size={15}/>Provider cost</dt><dd title="As reported by OmniDimension">{data.cost.toFixed(2)}</dd></div>}
        </dl></Panel>
      </div>
      <div className="grid-main">
        <Panel><h3>Recent conversations</h3><div className="recent">{data.recent.map(row => <button key={value(row.id)} onClick={() => setOpen(value(row.id))}>
          <span className="avatar">{row.recording_ready ? <Mic size={15}/> : <MessageSquare size={15}/>}</span>
          <span className="grow"><strong>{callerName(row)}</strong><small>{display(row.started_at,"started_at",timezone)} · {value(row.channel)}</small></span>
          <Sentiment value={row.sentiment}/><small>{row.duration == null ? "—" : talkTime(Number(row.duration))}</small></button>)}
          {!data.recent.length && <p className="muted">No conversations in this range.</p>}</div></Panel>
        <Panel><h3>Lead stages</h3><Bars rows={(crm.data?.stages || []) as Row[]}/>
          {data.interest.length > 0 && <><h3 className="spaced">Interest level</h3><Bars rows={data.interest}/></>}</Panel>
      </div>
    </>}
    {open && <CallDrawer id={open} workspace={id} timezone={timezone} close={() => setOpen("")}/>}
  </>;
}
