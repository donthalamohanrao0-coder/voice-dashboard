"use client";

import { Bot } from "lucide-react";
import { Skeletons } from "./analytics";
import { Panel, talkTime, useData, type Member } from "./shared";

type Agent = {
  id: string; name: string; type: string | null; language: string | null; voice: string | null; voiceProvider: string | null;
  model: string | null; account: string | null; calls: number; completed: number; seconds: number;
};

export function Agents({ member, admin, version }: { member?: Member; admin: boolean; version: number }) {
  const { data, error } = useData<Agent[]>(`/api/agents?workspace=${admin ? "" : member?.workspaces.id || ""}`, version);
  if (error) return <p className="notice error" role="alert">{error}</p>;
  if (!data) return <Skeletons/>;
  if (!data.length) return <Panel className="empty"><Bot size={30}/><h3>No voice agent yet</h3>
    <p className="muted">{admin ? "Connect OmniDimension in Settings to list your agents." : "Your administrator has not assigned an agent."}</p></Panel>;
  return <>
    <p className="muted">{admin ? `${data.length} agents on your OmniDimension account. Call figures cover the last year.` : "Call figures cover the last year."}</p>
    <div className="accounts">{data.map(agent => <Panel key={agent.id} className="account">
      <div className="row"><span className="avatar"><Bot size={17}/></span>
        <div className="grow"><h3>{agent.name}</h3><small>Agent ID {agent.id}</small></div>
        {admin && <span className={agent.account ? "pill ok" : "pill off"}>{agent.account ? "Assigned" : "Free"}</span>}</div>
      {admin && <div className="agent-chip">{agent.account ? `Sub-account: ${agent.account}` : "Not assigned to a sub-account"}</div>}
      <dl className="figures">
        <div><dt>Calls</dt><dd>{agent.calls}</dd></div>
        <div><dt>Completed</dt><dd>{agent.calls ? `${Math.round(agent.completed / agent.calls * 100)}%` : "—"}</dd></div>
        <div><dt>Talk time</dt><dd>{talkTime(agent.seconds)}</dd></div>
      </dl>
      <dl className="traits">{([["Type",agent.type],["Language",agent.language],["Voice",agent.voice],["Voice provider",agent.voiceProvider],["Model",agent.model]] as const)
        .map(([name, item]) => item && <div key={name}><dt>{name}</dt><dd>{item}</dd></div>)}</dl>
    </Panel>)}</div>
  </>;
}
