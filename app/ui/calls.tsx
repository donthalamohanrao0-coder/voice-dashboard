"use client";

import { useEffect, useState } from "react";
import { MessageSquare, Mic, Search } from "lucide-react";
import { Kpis, RangePicker, Skeletons, type Insights } from "./analytics";
import { CallDrawer, callerName, Sentiment, turns } from "./call-detail";
import { display, Panel, talkTime, useData, value, type Member, type Row } from "./shared";

export function Calls({ member, version }: { member: Member; version: number }) {
  const { id, timezone } = member.workspaces;
  const [days, setDays] = useState(90);
  const [page, setPage] = useState(1);
  const [typed, setTyped] = useState("");
  const [filters, setFilters] = useState({ search: "", direction: "", channel: "", sentiment: "" });
  const [open, setOpen] = useState("");
  const insights = useData<Insights>(`/api/insights?workspace=${id}&days=${days}`, version);
  const list = useData<{ rows: Row[]; more: boolean }>(`/api/crm/calls?${new URLSearchParams({ workspace: id, page: String(page), ...filters })}`, version);
  const set = (key: keyof typeof filters, next: string) => { setFilters(current => ({ ...current, [key]: next })); setPage(1); };
  useEffect(() => {
    const timer = setTimeout(() => { setFilters(current => current.search === typed ? current : { ...current, search: typed }); }, 300);
    return () => clearTimeout(timer);
  }, [typed]);
  const select = (key: "direction" | "channel" | "sentiment", name: string, options: string[]) =>
    <select aria-label={name} value={filters[key]} onChange={event => set(key, event.target.value)}>
      <option value="">{name}</option>{options.map(option => <option key={option} value={option}>{option}</option>)}</select>;
  const error = insights.error || list.error;
  return <>
    <div className="row"><h2>Overview</h2><RangePicker days={days} choose={setDays}/></div>
    {error && <p className="notice error" role="alert">{error}</p>}
    {insights.data ? <Kpis data={insights.data} days={days} timezone={timezone}/> : !error && <Skeletons/>}
    <div className="toolbar">
      <div className="search"><Search size={15}/><input value={typed} onChange={event => { setTyped(event.target.value); setPage(1); }}
        placeholder="Search what was said, or a phone number" aria-label="Search conversations"/></div>
      {select("direction","All directions",["inbound","outbound"])}
      {select("channel","All channels",["Call","Web Call","Chat","Widget-Chat","Widget-Call","WhatsApp"])}
      {select("sentiment","All sentiment",["Positive","Neutral","Negative"])}
    </div>
    <Panel className="conversations">
      {list.data?.rows.map(row => {
        const lines = turns(row.transcript);
        const preview = value(row.summary) || (lines.find(line => !line.agent) || lines[0])?.text || "No transcript captured";
        return <button key={value(row.id)} onClick={() => setOpen(value(row.id))}>
          <span className="avatar">{row.recording_ready ? <Mic size={16}/> : <MessageSquare size={16}/>}</span>
          <span className="who"><strong>{callerName(row)}</strong><small>{value(row.channel)} · {value(row.direction)}</small></span>
          <span className="preview">{preview}</span>
          <Sentiment value={row.sentiment}/>
          <span className="when"><strong>{row.duration == null ? "—" : talkTime(Number(row.duration))}</strong>
            <small>{display(row.started_at,"started_at",timezone)}</small></span>
        </button>;
      })}
      {!list.data?.rows.length && <p className="empty-message">{!list.data && !error ? "Loading conversations…" : "No conversations match."}</p>}
    </Panel>
    <div className="row pager"><button className="ghost" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
      <span>Page {page}</span><button className="ghost" disabled={!list.data?.more} onClick={() => setPage(page + 1)}>Next</button></div>
    {open && <CallDrawer id={open} workspace={id} timezone={timezone} close={() => setOpen("")}/>}
  </>;
}
