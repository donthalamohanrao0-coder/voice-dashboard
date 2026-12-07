"use client";

import { useEffect, useState, type FormEvent, type PointerEvent, type ReactNode } from "react";
import { Moon, Sun, X } from "lucide-react";

export type Row = Record<string, unknown>;
export type Member = { role: string; agent?: string; workspaces: { id: string; name: string; timezone: string; currency: string } };
export type Field = [key: string, label: string, type?: string | string[]];

export const label = (key: string) => key.replaceAll("_"," ").replace(/^./, value => value.toUpperCase());
export const value = (item: unknown) => item == null ? "" : String(item);
export function display(item: unknown, key = "", timezone?: string) {
  if (item == null || item === "") return "—";
  if (key.endsWith("_at") && !Number.isNaN(Date.parse(String(item)))) {
    return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: timezone }).format(new Date(String(item)));
  }
  if (typeof item === "object") return JSON.stringify(item, null, 2);
  return typeof item === "boolean" ? (item ? "Yes" : "No") : String(item);
}
export function talkTime(seconds: number) {
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
export async function api<T>(url: string, method = "GET", data?: Row): Promise<T> {
  const response = await fetch(url, { method, headers: { "Content-Type": "application/json" },
    body: data ? JSON.stringify(data) : undefined });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "Request failed.");
  return body;
}
export function formData(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  const form = event.currentTarget;
  return Object.fromEntries(Array.from(new FormData(form), ([key, entry]) => {
    const field = form.elements.namedItem(key);
    const text = String(entry);
    if (!text.trim()) return [key, key === "source" ? "Manual" : null];
    if (field instanceof HTMLInputElement && field.type === "datetime-local") return [key, new Date(text).toISOString()];
    if (field instanceof HTMLInputElement && field.type === "number") return [key, Number(text)];
    return [key, key === "password" ? text : text.trim()];
  }));
}
// Feeds the pointer position to the CSS spotlight on .glow cards.
export function spotlight(event: PointerEvent<HTMLElement>) {
  const card = (event.target as HTMLElement).closest<HTMLElement>(".glow");
  if (!card) return;
  const box = card.getBoundingClientRect();
  card.style.setProperty("--x", `${event.clientX - box.left}px`);
  card.style.setProperty("--y", `${event.clientY - box.top}px`);
}
export function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <article className={`card glow ${className}`}>{children}</article>;
}
export function Stat({ icon, name, figure, hint }: { icon: ReactNode; name: string; figure: ReactNode; hint?: string }) {
  return <div className="card glow stat"><span className="stat-icon">{icon}</span><small>{name}</small>
    <strong>{figure}</strong>{hint && <em>{hint}</em>}</div>;
}
export function Modal({ title, close, children, drawer }: { title: string; close: () => void; children: ReactNode; drawer?: boolean }) {
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [close]);
  return <div className={drawer ? "overlay side" : "overlay"} onMouseDown={event => { if (event.target === event.currentTarget) close(); }}>
    <div className={drawer ? "modal drawer" : "modal"} role="dialog" aria-modal="true" aria-label={title}>
      <div className="row"><h2>{title}</h2><button className="icon-button" aria-label="Close" onClick={close}><X size={18}/></button></div>
      {children}
    </div>
  </div>;
}
export function Form({ fields, row, leads = [], members = [], action, submit = "Save", busy }: {
  fields: Field[]; row?: Row; leads?: Row[]; members?: Row[]; action: (data: Row) => void; submit?: string; busy?: boolean;
}) {
  return <form onSubmit={event => action(formData(event))}>
    <div className="form-grid">{fields.map(([key, caption, type]) => {
      let initial = value(row?.[key]);
      if (Array.isArray(type)) return <label key={key}>{caption}<select name={key} defaultValue={initial || type[0]}>
        {type.map(option => <option key={option}>{option}</option>)}</select></label>;
      if (type === "lead" || type === "lead-required" || type === "member") {
        const choices = (type === "member" ? members.filter(row => row.active).map(row =>
          [value(row.user_id), `${row.role} · ${value(row.user_id).slice(0,8)}`]) : leads.map(row => [value(row.id), value(row.name)]));
        return <label key={key}>{caption}<select name={key} defaultValue={initial} required={type === "lead-required"}>
          <option value="">Select…</option>{initial && !choices.some(([id]) => id === initial) && <option>{initial}</option>}
          {choices.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>;
      }
      if (type === "datetime-local" && initial) {
        const date = new Date(initial);
        initial = new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0,16);
      }
      const password = type === "password" || type === "new-password" || type === "secret";
      return <label key={key}>{caption}<input name={key} defaultValue={initial}
        type={password ? "password" : type === "required" ? "text" : type || "text"}
        required={["required","datetime-local","date","password","new-password"].includes(type || "")}
        minLength={type === "new-password" ? 10 : undefined}
        autoComplete={type === "new-password" || type === "secret" ? "new-password" : type === "password" ? "current-password" : undefined}
        min={type === "number" ? 0 : undefined} max={type === "number" ? 100 : undefined}/></label>;
    })}</div>
    <button className="primary" disabled={busy}>{busy ? "Working…" : submit}</button>
  </form>;
}
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  async function run(action: () => Promise<void>) {
    setBusy(true); setNotice(undefined);
    try { await action(); } catch (error) { setNotice({ text: (error as Error).message, error: true }); }
    finally { setBusy(false); }
  }
  const feedback = notice && <p className={notice.error ? "notice error" : "notice"} role={notice.error ? "alert" : "status"}>{notice.text}</p>;
  return { busy, run, setNotice, feedback };
}
// Last good response per URL, so revisiting a screen paints immediately while it refreshes.
const cache = new Map<string, unknown>();
export const clearCache = () => cache.clear();
export const cached = <T,>(url: string) => cache.get(url) as T | undefined;
export async function load<T>(url: string) {
  const body = await api<T>(url);
  cache.set(url, body);
  return body;
}
export function useData<T>(url: string, version = 0) {
  const [state, setState] = useState<{ url: string; data?: T; error?: string }>({ url, data: cached<T>(url) });
  useEffect(() => {
    let live = true;
    load<T>(url).then(data => { if (live) setState({ url, data }); })
      .catch((error: Error) => { if (live) setState({ url, data: cached<T>(url), error: error.message }); });
    return () => { live = false; };
  }, [url, version]);
  const current = state.url === url ? state : { data: cached<T>(url), error: undefined };
  return { data: current.data, error: current.error };
}
export type SyncResult = { skipped: boolean; calls: number; leads: number };
export const sync = (workspace: string, force = false) => api<SyncResult>("/api/sync", "POST", { workspace, force });

export function ThemeToggle() {
  function toggle() {
    const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("voicedesk.theme", next);
  }
  // Both icons are rendered and CSS shows one, so server and client markup always match.
  return <button className="icon-button theme-toggle" aria-label="Switch light or dark theme" title="Light / dark theme" onClick={toggle}>
    <Sun size={16} className="sun"/><Moon size={16} className="moon"/></button>;
}
