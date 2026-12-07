"use client";

import { useCallback, useEffect, useState } from "react";
import { BarChart3, Bot, Building2, CheckCircle2, Clock, PhoneCall, Plus, RefreshCw, Search, Settings2 } from "lucide-react";
import { RangePicker } from "./analytics";
import { api, cached, display, Form, formData, load as fetchData, Modal, Panel, Stat, sync, talkTime, useAction, value } from "./shared";

export type Account = {
  id: string; name: string; status: string; timezone: string; currency: string; agent_id: string | null; agent_name: string | null;
  last_sync: string | null; calls: number; completed: number; seconds: number;
  users: { id: string; email: string; role: string; active: boolean }[];
};
type Overview = { accounts: Account[]; connected: boolean; providerTimezone?: string; canManageLogins: boolean };
type Agent = { id: string; name: string };

function AgentSelect({ agents, accounts, current }: { agents?: Agent[]; accounts: Account[]; current?: string | null }) {
  const taken = new Map(accounts.filter(item => item.agent_id).map(item => [item.agent_id, item.name]));
  return <label>AI voice agent<select name="agent" required defaultValue={current || ""} key={agents ? "ready" : "loading"}>
    <option value="">{agents ? "Choose an agent…" : "Loading agents…"}</option>
    {agents?.map(agent => {
      const owner = agent.id === current ? undefined : taken.get(agent.id);
      return <option key={agent.id} value={agent.id} disabled={Boolean(owner)}>{agent.name}{owner ? ` — assigned to ${owner}` : ""}</option>;
    })}
  </select></label>;
}

export function Admin({ view, manage, version }: { view: "admin" | "settings"; manage: (workspace: string) => void; version: number }) {
  const [data, setData] = useState<Overview | undefined>(() => cached<Overview>("/api/admin?days=90"));
  const [days, setDays] = useState(90);
  const [search, setSearch] = useState("");
  const [agents, setAgents] = useState<Agent[]>();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState("");
  const [webhook, setWebhook] = useState("");
  const { busy, run, setNotice, feedback } = useAction();
  const load = async () => setData(await fetchData(`/api/admin?days=${days}`));
  const loadAgents = async () => setAgents(await api("/api/admin?agents=1"));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void run(load); }, [days, version]);
  const post = (body: Record<string, unknown>) => api("/api/admin","POST",body);
  const close = useCallback(() => { setCreating(false); setEditing(""); setWebhook(""); setNotice(undefined); }, [setNotice]);
  const account = data?.accounts.find(item => item.id === editing);

  if (!data) return <>{feedback || <div className="stats">{[1,2,3,4].map(n => <div key={n} className="card skeleton"/>)}</div>}</>;

  if (view === "settings") return <>
    {feedback}
    <Panel><h2>OmniDimension connection</h2>
      <p className="muted">{data.connected ? `Connected · provider timezone ${data.providerTimezone}. Saving again replaces the key for every sub-account.`
        : "Connect once. Every sub-account uses this key through its assigned agent; they never see it."}</p>
      <Form fields={[["key","API key (leave blank to use the server's OMNI_API_KEY)","secret"],["timezone","Provider account timezone","required"]]}
        row={{ timezone: data.providerTimezone || "Asia/Kolkata" }} submit={data.connected ? "Replace key" : "Connect"} busy={busy}
        action={body => void run(async () => { await post({ ...body, action: "connect" }); setAgents(undefined); await load(); setNotice({ text: "OmniDimension connected." }); })}/>
    </Panel>
    {!data.canManageLogins && <p className="notice error">Add SUPABASE_SERVICE_ROLE_KEY to the server environment to create sub-account logins.</p>}
  </>;

  const totals = data.accounts.reduce((sum, item) => ({ calls: sum.calls + item.calls, completed: sum.completed + item.completed,
    seconds: sum.seconds + Number(item.seconds) }), { calls: 0, completed: 0, seconds: 0 });
  const shown = data.accounts.filter(item => `${item.name} ${item.agent_name} ${item.users.map(user => user.email).join(" ")}`
    .toLowerCase().includes(search.toLowerCase()));

  return <>
    {!creating && !editing && feedback}
    {!data.connected && <p className="notice error">Connect OmniDimension in Settings before creating sub-accounts.</p>}
    {data.connected && !data.canManageLogins && <p className="notice error">Add SUPABASE_SERVICE_ROLE_KEY to the server environment to create sub-account logins.</p>}
    <div className="stats">
      <Stat icon={<Building2 size={18}/>} name="Sub-accounts" figure={data.accounts.length}
        hint={`${data.accounts.filter(item => item.status === "active").length} active`}/>
      <Stat icon={<PhoneCall size={18}/>} name="Total calls" figure={totals.calls}/>
      <Stat icon={<CheckCircle2 size={18}/>} name="Completion rate" figure={totals.calls ? `${Math.round(totals.completed / totals.calls * 100)}%` : "—"}/>
      <Stat icon={<Clock size={18}/>} name="Talk time" figure={talkTime(totals.seconds)}/>
    </div>
    <div className="toolbar">
      <div className="search"><Search size={15}/><input value={search} onChange={event => setSearch(event.target.value)}
        placeholder="Search sub-accounts, agents or emails" aria-label="Search sub-accounts"/></div>
      <RangePicker days={days} choose={setDays}/>
      <button className="primary" disabled={!data.connected || !data.canManageLogins}
        onClick={() => { setCreating(true); if (!agents) void run(loadAgents); }}><Plus size={16}/>New sub-account</button>
    </div>
    <div className="accounts">{shown.map(item => <Panel key={item.id} className="account">
      <div className="row"><span className="avatar">{item.name.slice(0,2).toUpperCase()}</span>
        <div className="grow"><h3>{item.name}</h3><small>{item.users[0]?.email || "No login yet"}</small></div>
        <span className={item.status === "active" ? "pill ok" : "pill off"}>{item.status}</span></div>
      <div className="agent-chip"><Bot size={15}/>{item.agent_name || "No agent assigned"}</div>
      <dl className="figures">
        <div><dt>Calls</dt><dd>{item.calls}</dd></div>
        <div><dt>Completed</dt><dd>{item.calls ? `${Math.round(item.completed / item.calls * 100)}%` : "—"}</dd></div>
        <div><dt>Talk time</dt><dd>{talkTime(Number(item.seconds))}</dd></div>
      </dl>
      <small>Last sync: {display(item.last_sync,"last_at")}</small>
      <div className="row actions">
        <button className="ghost" disabled={item.status !== "active"} onClick={() => manage(item.id)}><BarChart3 size={14}/>Analytics</button>
        <button className="ghost" disabled={busy || item.status !== "active" || !item.agent_id} onClick={() => void run(async () => {
          const result = await sync(item.id, true); await load(); setNotice({ text: `${item.name}: ${result.calls} calls synced, ${result.leads} new leads.` });
        })}><RefreshCw size={14}/>Sync</button>
        <button className="ghost" onClick={() => {
          setNotice(undefined); setEditing(item.id);
          void run(async () => {
            if (!agents) await loadAgents();
            if (item.status === "active") setWebhook((await api<{ webhookPath?: string }>(`/api/integration?workspace=${item.id}`)).webhookPath || "");
          });
        }}><Settings2 size={14}/>Manage</button>
      </div>
    </Panel>)}</div>
    {!shown.length && <Panel className="empty"><Building2 size={30}/><h3>{data.accounts.length ? "No matches" : "No sub-accounts yet"}</h3>
      <p className="muted">{data.accounts.length ? "Try a different search." : "Create one, give it a login and assign its voice agent."}</p></Panel>}

    {creating && <Modal title="New sub-account" close={close}>
      {feedback}
      <form onSubmit={event => { const body = formData(event); void run(async () => {
        await post({ ...body, action: "create" }); setCreating(false); await load(); setNotice({ text: "Sub-account created." });
      }); }}>
        <div className="form-grid">
          <label>Business name<input name="name" required maxLength={120}/></label>
          <AgentSelect agents={agents} accounts={data.accounts}/>
          <label>Login email<input name="email" type="email" required autoComplete="off"/></label>
          <label>Temporary password<input name="password" type="password" required minLength={10} autoComplete="new-password"/></label>
          <label>Timezone<input name="timezone" required defaultValue="Asia/Kolkata"/></label>
          <label>Currency<input name="currency" required defaultValue="INR" maxLength={3}/></label>
        </div>
        <button className="primary" disabled={busy}>{busy ? "Working…" : "Create sub-account"}</button>
      </form>
    </Modal>}

    {account && <Modal title={account.name} close={close}>
      {feedback}
      <form className="inline" onSubmit={event => { const body = formData(event); void run(async () => {
        await post({ ...body, action: "assign", workspace: account.id }); await load(); setNotice({ text: "Voice agent assigned." });
      }); }}>
        <AgentSelect agents={agents} accounts={data.accounts} current={account.agent_id}/>
        <button className="primary" disabled={busy || account.status !== "active"}>Assign</button>
      </form>
      <h3>Logins</h3>
      {account.users.map(user => <div className="login-row" key={user.id}>
        <div className="row"><span className="grow">{user.email} <small>{user.role}{user.active ? "" : " · disabled"}</small></span>
          <button className="ghost" disabled={busy || account.status !== "active"} onClick={() => void run(async () => {
            await api("/api/workspace","POST",{ action: "member", workspace: account.id, member: user.id, role: user.role, enabled: !user.active }); await load();
          })}>{user.active ? "Disable" : "Enable"}</button></div>
        <form className="inline" onSubmit={event => { const form = event.currentTarget; const body = formData(event); void run(async () => {
          await post({ ...body, action: "password", workspace: account.id, member: user.id }); form.reset(); setNotice({ text: `Password updated for ${user.email}.` });
        }); }}>
          <input name="password" type="password" required minLength={10} placeholder="New password" aria-label={`New password for ${user.email}`} autoComplete="new-password"/>
          <button className="ghost" disabled={busy}>Reset password</button>
        </form>
      </div>)}
      <details><summary>Add another login</summary>
        <Form fields={[["email","Email","email"],["password","Temporary password","new-password"],["role","Role",["manager","sales","viewer"]]]}
          submit="Add login" busy={busy} action={body => void run(async () => {
            await post({ ...body, action: "addUser", workspace: account.id }); await load(); setNotice({ text: "Login added." });
          })}/>
      </details>
      {webhook && <details><summary>Automatic sync webhook</summary><p className="muted">Add this URL to the agent in OmniDimension.</p>
        <code>{value(typeof location === "undefined" ? "" : location.origin)}{webhook}</code></details>}
      <button className={account.status === "active" ? "danger" : "primary"} disabled={busy} onClick={() => void run(async () => {
        await post({ action: "status", workspace: account.id, status: account.status === "active" ? "suspended" : "active" }); await load();
      })}>{account.status === "active" ? "Suspend sub-account" : "Reactivate sub-account"}</button>
    </Modal>}
  </>;
}
