"use client";

import { useState } from "react";
import { api, display, label, useAction, value, type Row } from "./shared";

type LiveDetail = {
  call: Row; diagnostics: Row | null; transfer: Row | null; interactions: Row[];
  events: (Row & { turns: Row[] }) | null;
};
export function DetailFields({ row }: { row: Row }) {
  return <dl className="record-detail">{Object.entries(row).filter(([, item]) => item != null).map(([key,item]) =>
    <div key={key}><dt>{label(key)}</dt><dd>{display(item)}</dd></div>)}</dl>;
}
export function LiveCall({ id, workspace }: { id: string; workspace: string }) {
  const [detail, setDetail] = useState<LiveDetail>();
  const { busy, run, feedback } = useAction();
  return <section className="timeline">
    <div className="row"><h3 className="grow">Technical details</h3>
      <button className="ghost" disabled={busy} onClick={() => void run(async () => {
        setDetail(await api(`/api/calls/${id}/live?workspace=${workspace}`));
      })}>{busy ? "Loading…" : detail ? "Refresh" : "Show"}</button>
    </div>
    {feedback}
    {detail && <>
      <DetailFields row={detail.call}/>
      {detail.diagnostics && <details><summary>Provider diagnostics and usage</summary><DetailFields row={detail.diagnostics}/></details>}
      {detail.transfer && <details><summary>Transfer result</summary><DetailFields row={detail.transfer}/></details>}
      <details open><summary>Event timeline</summary>
        {!detail.events ? <p>OmniDimension did not return an event timeline. Transcript and interactions are shown when available.</p> : <>
          <DetailFields row={Object.fromEntries(Object.entries(detail.events).filter(([key]) => key !== "turns"))}/>
          {detail.events.timeline_available === false && <p>OmniDimension returned transcript turns only for this call.</p>}
          {detail.events.truncated === true && <p>OmniDimension reported a truncated timeline.</p>}
          {detail.events.turns.map((event,index) => <div className="event-turn" key={index}>
            <strong>{typeof event.t_ms === "number" ? `${(event.t_ms / 1000).toFixed(2)}s · ` : ""}{value(event.speaker || event.kind || "Event")}</strong>
            <DetailFields row={Object.fromEntries(Object.entries(event).filter(([key]) => !["speaker","t_ms"].includes(key)))}/>
          </div>)}
        </>}
      </details>
      {detail.interactions.length > 0 && <details><summary>Provider interactions ({detail.interactions.length})</summary>
        {detail.interactions.map((interaction,index) => <DetailFields row={interaction} key={index}/>)}
      </details>}
    </>}
  </section>;
}
