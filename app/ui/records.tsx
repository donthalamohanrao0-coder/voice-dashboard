"use client";

import { useEffect, useState } from "react";
import { api, cached, display, Form, formData, label, load, Modal, Panel, useAction, value, type Field, type Member, type Row } from "./shared";

const stages = ["New","Attempted","Contacted","Qualified","Appointment requested","Booked","Won","Lost"];
const definitions: Record<string, { columns: string[]; fields: Field[]; singular: string }> = {
  leads: { singular: "lead", columns: ["name","phone","stage","score","source","created_at"],
    fields: [["name","Name","required"],["company","Company"],["phone","Phone (E.164)","tel"],["email","Email","email"],
      ["source","Source"],["external_id","External ID"],["stage","Stage",stages],["owner_id","Assignee","member"],
      ["score","Score","number"],["consent","Call permission",["unknown","granted","withdrawn"]],["consent_evidence","Permission evidence"]] },
  tasks: { singular: "task", columns: ["title","status","due_at","notes"],
    fields: [["title","Title","required"],["lead_id","Linked lead","lead"],["owner_id","Assignee","member"],
      ["due_at","Due date and time","datetime-local"],["status","Status",["open","completed"]],["notes","Notes"]] },
  appointments: { singular: "appointment", columns: ["resource","service","starts_at","ends_at","status"],
    fields: [["lead_id","Linked lead","lead-required"],["resource","Exclusive resource","required"],["service","Service"],
      ["starts_at","Start","datetime-local"],["ends_at","End","datetime-local"],["status","Status",
        ["requested","pending verification","confirmed","reschedule requested","cancelled","completed","no-show"]]] },
};

function cell(row: Row, key: string, timezone: string) {
  return display(row[key], key, timezone);
}

export function Records({ member, section, version }: { member: Member; section: string; version: number }) {
  const { role, workspaces: workspace } = member;
  const first = `/api/crm/${section}?${new URLSearchParams({ workspace: member.workspaces.id, page: "1", search: "", archived: "false", direction: "", channel: "" })}`;
  const [rows, setRows] = useState<Row[]>(() => cached<{ rows: Row[] }>(first)?.rows || []);
  const [fetched, setFetched] = useState(() => Boolean(cached(first)));
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [search, setSearch] = useState("");
  const direction = "", channel = "";
  const [selected, setSelected] = useState<Row>();
  const [editor, setEditor] = useState(false);
  const [timeline, setTimeline] = useState<Record<string, Row[]>>({});
  const [leads, setLeads] = useState<Row[]>([]);
  const [members, setMembers] = useState<Row[]>([]);
  const [kanban, setKanban] = useState(false);
  const [archives, setArchives] = useState(false);
  const [csv, setCsv] = useState("");
  const [preview, setPreview] = useState<{ rows: Row[]; errors: { row: number; error: string }[] }>();
  const { busy, run, setNotice, feedback } = useAction();
  const definition = definitions[section];
  const owner = role === "owner";
  const manager = owner || role === "manager";
  const url = (resource: string, params?: Record<string,string>) =>
    `/api/crm/${resource}?${new URLSearchParams({ workspace: workspace.id, ...params })}`;
  const list = (resource: string, params?: Record<string,string>) => api<{ rows: Row[]; more: boolean }>(url(resource,params));
  async function refresh() {
    if (definition) {
      const result = await load<{ rows: Row[]; more: boolean }>(url(section,{ page: String(page), search, archived: String(archives), direction, channel }));
      setRows(result.rows); setMore(result.more); setFetched(true);
    }
    if (["leads","appointments","tasks"].includes(section)) setMembers((await list("memberships")).rows);
    if (["appointments","tasks"].includes(section)) setLeads((await list("leads")).rows);
  }
  useEffect(() => {
    const timer = setTimeout(() => {
      void run(refresh);
    }, search ? 250 : 0);
    return () => clearTimeout(timer);
    // These are the input values that change the displayed collection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, search, archives, direction, channel, version]);
  async function open(row: Row) {
    setEditor(false); setTimeline({});
    setSelected(row);
    if (section === "leads") {
      setTimeline(Object.fromEntries(await Promise.all(["lead_events","notes","appointments","tasks","calls"].map(async key =>
        [key, (await list(key,{ lead: value(row.id) })).rows]))));
    }
  }
  async function write(resource: string, data: Row, id?: string) {
    return api<Row>(url(resource,id ? { id } : undefined),id ? "PATCH" : "POST",data);
  }
  const add = manager && ["leads","appointments","tasks"].includes(section) || role === "sales" && section === "tasks";
  const edit = add || role === "sales" && section === "leads";
  return <>
    {feedback}
    {definition && <>
      <div className="toolbar">
        {section === "leads" && <>
          <input value={search} placeholder="Search name, phone, email or ID" aria-label="Search leads" onChange={event => { setSearch(event.target.value); setPage(1); }}/>
          <button className="ghost" onClick={() => setKanban(!kanban)}>{kanban ? "Table view" : "Kanban view"}</button>
          <button className="ghost" onClick={() => { setArchives(!archives); setPage(1); }}>{archives ? "Hide archived" : "Include archived"}</button>
        </>}
        {add && <button className="primary" onClick={() => { setSelected(undefined); setEditor(true); }}>Add {definition.singular}</button>}
      </div>
      {section === "leads" && <p className="muted">Callers who share a name or number are added here automatically from your voice agent&apos;s calls.</p>}
      {section === "leads" && manager && <details className="card">
        <summary>Import leads from CSV</summary>
        <p>Use CSV headers such as name, phone, email, source and external_id. Existing source and external ID pairs are skipped.</p>
        <form onSubmit={event => {
          event.preventDefault();
          const file = new FormData(event.currentTarget).get("file");
          void run(async () => {
            if (!(file instanceof File) || !file.size || file.size > 400_000) throw new Error("Choose a CSV file under 400 KB.");
            const text = await file.text();
            setPreview(await api(url("leads/import"),"POST",{ csv: text })); setCsv(text);
          });
        }}>
          <label>Lead CSV<input name="file" type="file" accept=".csv,text/csv" required onChange={() => { setPreview(undefined); setCsv(""); }}/></label>
          <button className="ghost" disabled={busy}>Preview CSV</button>
        </form>
        {preview && <>
          <p>{preview.rows.length} valid rows · {preview.errors.length} invalid rows</p>
          {preview.rows.slice(0,5).map((row,index) => <p key={index}>{value(row.name)} · {display(row.phone)} · {value(row.source)}</p>)}
          {preview.errors.map(item => <p key={item.row} className="notice error">Row {item.row}. {item.error}</p>)}
          <button className="primary" disabled={busy || Boolean(preview.errors.length) || !preview.rows.length} onClick={() => void run(async () => {
            const result = await api<{ inserted: number; duplicates: number }>(url("leads/import"),"POST",{ csv, commit: true });
            setNotice({ text: `${result.inserted} imported, ${result.duplicates} existing records skipped.` });
            setPreview(undefined); setCsv(""); await refresh();
          })}>Import valid rows</button>
        </>}
      </details>}
      {kanban ? <div className="kanban">{stages.map(stage => <article className="card glow" key={stage}><h3>{stage}</h3>
        {rows.filter(row => row.stage === stage).map(row => <button className="ghost" key={value(row.id)} onClick={() => void run(() => open(row))}>{value(row.name)}</button>)}
      </article>)}</div> : <div className="card table-card"><table>
        <thead><tr>{definition.columns.map(key => <th key={key}>{label(key)}</th>)}<th>Action</th></tr></thead>
        <tbody>{rows.map(row => <tr key={value(row.id)}>
          {definition.columns.map(key => <td key={key}>{cell(row,key,workspace.timezone)}</td>)}
          <td><button className="link" disabled={busy} onClick={() => void run(() => open(row))}>View</button></td>
        </tr>)}</tbody>
      </table>{!rows.length && <p className="empty-message">{busy || !fetched ? "Loading records…" : "No records to display."}</p>}</div>}
      <div className="row pager"><button className="ghost" disabled={page === 1 || busy} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page}</span><button className="ghost" disabled={!more || busy} onClick={() => setPage(page + 1)}>Next</button></div>
      {(selected || editor) && <Modal title={editor ? `${selected ? "Edit" : "Add"} ${definition.singular}`
          : value(selected?.name || selected?.title || label(definition.singular))}
        close={() => { setSelected(undefined); setEditor(false); }}>
        {feedback}
        {editor ? <Form key={value(selected?.id) || "new"} fields={role === "sales" && section === "leads" ? [["stage","Stage",stages]] : definition.fields}
          row={selected} leads={leads} members={members} busy={busy} action={data => void run(async () => {
            const result = await write(section,data,value(selected?.id)); await refresh(); await open(result);
          })}/> : selected && <>
          <dl className="record-detail">{Object.entries(selected).filter(([key,item]) => !["tenant_id","id","owner_id","lead_id"].includes(key) && item != null && item !== "").map(([key,item]) =>
            <div key={key}><dt>{label(key)}</dt><dd>{display(item,key,workspace.timezone)}</dd></div>)}</dl>
          <div className="row">{edit && <button className="primary" onClick={() => setEditor(true)}>Edit</button>}
            {manager && section === "leads" && <button className="ghost" disabled={busy} onClick={() => void run(async () => {
              const row = await write("leads",{ archived: !selected.archived },value(selected.id)); await refresh(); await open(row);
            })}>{selected.archived ? "Restore lead" : "Archive lead"}</button>}
          </div>
          {section === "leads" && role !== "viewer" && <form onSubmit={event => {
            const data = formData(event); const form = event.currentTarget;
            void run(async () => { await write("notes",{ ...data, lead_id: selected.id }); form.reset(); await open(selected); });
          }}><label>Note<textarea name="body" required maxLength={5000}/></label><button className="primary" disabled={busy}>Add note</button></form>}
          {Object.entries(timeline).map(([key,items]) => <section className="timeline" key={key}><h3>{label(key)}</h3>
            {items.length ? items.map(item => <p key={value(item.id)}>{display(item.started_at || item.created_at,"created_at",workspace.timezone)} ·{" "}
              {display(item.body || item.kind || item.outcome || item.status)} {item.detail ? JSON.stringify(item.detail) : ""}</p>) : <p>No related records.</p>}
          </section>)}
        </>}
      </Modal>}
    </>}
    {!definition && <p>This page is unavailable.</p>}
  </>;
}

