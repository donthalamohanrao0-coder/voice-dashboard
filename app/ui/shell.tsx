"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { BarChart3, Bot, CalendarDays, LayoutGrid, ListTodo, LogOut, Phone, RefreshCw, Settings, ShieldCheck, Users, Waves } from "lucide-react";
import { Admin } from "./admin";
import { Agents } from "./agents";
import { Analytics } from "./analytics";
import { Records } from "./records";
import { Calls } from "./calls";
import { api, clearCache, Form, label, Panel, spotlight, sync, ThemeToggle, useAction, type Member } from "./shared";

const workspaceNav = [["overview","Analytics",BarChart3],["calls","Calls",Phone],["leads","Leads",Users],["agents","Agents",Bot],
  ["appointments","Appointments",CalendarDays],["tasks","Tasks",ListTodo]] as const;

export function Shell() {
  const path = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<{ email: string; admin: boolean }>();
  const [members, setMembers] = useState<Member[]>([]);
  const [workspace, setWorkspace] = useState("");
  const [loading, setLoading] = useState(true);
  const { busy, run, setNotice, feedback } = useAction();
  const [version, setVersion] = useState(0);
  const [syncing, setSyncing] = useState(false);
  async function load(preferred?: string) {
    const [current, all] = await Promise.all([api<{ email: string; admin: boolean }>("/api/session"), api<Member[]>("/api/crm/workspaces")]);
    const list = all.filter(item => item.workspaces).sort((a, b) => Number(Boolean(b.agent)) - Number(Boolean(a.agent))
      || a.workspaces.name.localeCompare(b.workspaces.name));
    const choice = preferred || localStorage.getItem("voicedesk.workspace");
    setMembers(list); setUser(current);
    setWorkspace(list.find(item => item.workspaces.id === choice)?.workspaces.id || list[0]?.workspaces.id || "");
  }
  useEffect(() => {
    load().catch(error => {
      if (!/Sign in/.test(error.message)) setNotice({ text: error.message, error: true });
    }).finally(() => setLoading(false));
  }, [setNotice]);
  // Bring in new calls and leads from OmniDimension without anyone pressing a button.
  const refresh = useCallback(async (ids: string[], force = false) => {
    setSyncing(true);
    try {
      const results = await Promise.allSettled(ids.map(id => sync(id, force)));
      const failed = results.find(result => result.status === "rejected");
      if (failed) setNotice({ text: `Sync failed. ${(failed.reason as Error).message}`, error: true });
      if (results.some(result => result.status === "fulfilled" && !result.value.skipped)) setVersion(value => value + 1);
    } finally { setSyncing(false); }
  }, [setNotice]);
  const agentIds = members.filter(item => item.agent).map(item => item.workspaces.id).join();
  useEffect(() => {
    if (!agentIds) return;
    void refresh(agentIds.split(","));
    const timer = setInterval(() => { if (!document.hidden) void refresh(agentIds.split(",")); }, 180_000);
    return () => clearInterval(timer);
  }, [agentIds, refresh]);
  function choose(id: string) { setWorkspace(id); localStorage.setItem("voicedesk.workspace", id); }

  if (!user) return <div className="auth" onPointerMove={spotlight}>
    <div className="corner"><ThemeToggle/></div>
    <Panel className="auth-card">
      <span className="logo big"><Waves size={26}/></span>
      <h1>VoiceDesk <b>AI</b></h1>
      {loading ? <p className="muted">Loading…</p> : <>
        <p className="muted">Sign in to your voice agent dashboard</p>
        {feedback}
        <Form fields={[["email","Email","email"],["password","Password","password"]]} submit="Sign in" busy={busy}
          action={data => void run(async () => { await api("/api/session","POST",data); await load(); })}/>
        <small>Accounts are issued by your administrator.</small>
      </>}
    </Panel>
  </div>;

  const requested = path.split("/")[1] || (user.admin ? "admin" : "overview");
  const section = requested === "admin" && !user.admin ? "overview" : requested;
  const selected = members.find(item => item.workspaces.id === workspace);
  const adminView = user.admin && (section === "admin" || section === "settings");
  const platformPage = adminView || user.admin && section === "agents";
  const title = section === "admin" ? "Control center" : section === "overview" ? "Analytics" : label(section);
  const link = (key: string, name: string, Icon: typeof Phone) => <Link href={`/${key}`} key={key} aria-label={name} title={name}
    aria-current={section === key ? "page" : undefined}><Icon size={18}/><span>{name}</span></Link>;

  return <div className="shell" onPointerMove={spotlight}>
    <aside>
      <div className="brand"><span className="logo"><Waves size={18}/></span><span>VoiceDesk <b>AI</b></span></div>
      <nav>
        {user.admin && <>{link("admin","Control center",LayoutGrid)}<p>Sub-account</p>
          <select aria-label="Active sub-account" value={workspace} onChange={event => choose(event.target.value)}>
            {!members.length && <option value="">No sub-accounts</option>}
            {members.map(item => <option key={item.workspaces.id} value={item.workspaces.id}>{item.workspaces.name}</option>)}
          </select></>}
        {workspaceNav.map(([key, name, Icon]) => link(key, name, Icon))}
        {link("settings","Settings",Settings)}
      </nav>
      <div className="profile">
        <span className="avatar">{user.admin ? <ShieldCheck size={16}/> : user.email.slice(0,2).toUpperCase()}</span>
        <div><strong title={user.email}>{user.email}</strong><small>{user.admin ? "Main admin" : "Sub-account"}</small></div>
        <button className="icon-button" aria-label="Sign out" title="Sign out" onClick={() => void run(async () => {
          await api("/api/session","DELETE"); clearCache(); setUser(undefined); setMembers([]); router.push("/");
        })}><LogOut size={16}/></button>
      </div>
    </aside>
    <main>
      <header>
        <div><p>{platformPage ? "Administration" : selected?.workspaces.name || "Workspace"}</p><h1>{title}</h1></div>
        <div className="header-actions">
          {agentIds && <button className="ghost" disabled={syncing} onClick={() => void refresh(agentIds.split(","), true)}>
            <RefreshCw size={14} className={syncing ? "spin" : undefined}/>{syncing ? "Syncing…" : "Sync now"}</button>}
          <ThemeToggle/>
        </div>
      </header>
      <div className="page" key={`${section}:${workspace}`}>
        {feedback}
        {adminView ? <Admin version={version} view={section === "admin" ? "admin" : "settings"} manage={id => {
          void run(async () => { await load(id); choose(id); router.push("/overview"); });
        }}/> : section === "agents" ? <Agents member={selected} admin={user.admin} version={version}/>
          : section !== "settings" && (!selected
          ? <Panel className="empty"><h3>No active workspace</h3><p className="muted">{user.admin
            ? "Create a sub-account in the Control center first." : "Your account is not active. Contact your administrator."}</p></Panel>
          : section === "overview" ? <Analytics member={selected} version={version} admin={user.admin}/> : section === "calls" ? <Calls member={selected} version={version}/> : <Records key={section} member={selected} section={section} version={version}/>)}
        {section === "settings" && <Panel><h2>Change your password</h2>
          <Form fields={[["password","New password","new-password"]]} submit="Update password" busy={busy}
            action={data => void run(async () => { await api("/api/session","PATCH",data); setNotice({ text: "Password updated." }); })}/>
        </Panel>}
      </div>
    </main>
  </div>;
}
