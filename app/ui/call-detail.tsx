"use client";

import { useEffect, useRef, useState } from "react";
import { Download, Pause, Play, RotateCcw, RotateCw, Search, Sparkles } from "lucide-react";
import { LiveCall } from "./live-call";
import { api, display, label, Modal, talkTime, value, type Row } from "./shared";

export function callerName(row: Row) {
  const found = row.extracted as Row | null | undefined;
  const number = value(row.direction === "inbound" ? row.from_number : row.to_number);
  const name = value(found?.caller_name || row.caller);
  return name && !/^(not provided|unknown|n\/?a|none|false)$/i.test(name) ? name : number.startsWith("+") ? number : "Anonymous visitor";
}
export function Sentiment({ value: mood }: { value: unknown }) {
  const text = value(mood);
  if (!text) return null;
  return <span className={`mood ${text.toLowerCase()}`}><i/>{text}</span>;
}
// Splits "LLM: ..." / "User: ..." text into speaker turns.
export function turns(transcript: unknown) {
  const list: { agent: boolean; text: string }[] = [];
  for (const line of value(transcript).split(/\n|<br\s*\/?>/i)) {
    const match = /^\s*(llm|bot|agent|assistant|user|customer)\s*:\s*(.*)$/i.exec(line);
    if (match) list.push({ agent: !/user|customer/i.test(match[1]), text: match[2] });
    else if (line.trim()) {
      if (list.length) list[list.length - 1].text += "\n" + line;
      else list.push({ agent: true, text: line });
    }
  }
  return list.filter(turn => turn.text.trim());
}
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const BARS = 90;

function Player({ src, name }: { src: string; name: string }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [url, setUrl] = useState("");
  const [peaks, setPeaks] = useState<number[]>([]);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true, made = "";
    (async () => {
      const response = await fetch(src);
      if (!response.ok) throw new Error((await response.json()).error || "The recording could not be loaded.");
      const blob = await response.blob();
      if (!live) return;
      made = URL.createObjectURL(blob);
      setUrl(made);
      // The waveform is measured from the recording itself.
      const context = new AudioContext();
      try {
        const buffer = await context.decodeAudioData(await blob.arrayBuffer());
        const data = buffer.getChannelData(0), size = Math.floor(data.length / BARS) || 1;
        const levels = Array.from({ length: BARS }, (_, bar) => {
          let sum = 0;
          for (let i = bar * size; i < (bar + 1) * size && i < data.length; i++) sum += data[i] * data[i];
          return Math.sqrt(sum / size);
        });
        const top = Math.max(...levels) || 1;
        if (live) { setPeaks(levels.map(level => Math.max(.08, level / top))); setLength(buffer.duration); }
      } finally { void context.close(); }
    })().catch((failure: Error) => { if (live) setError(failure.message); });
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [src]);
  const seek = (to: number) => { if (audio.current) { audio.current.currentTime = Math.max(0, Math.min(length, to)); setTime(audio.current.currentTime); } };
  if (error) return <p className="notice error">{error}</p>;
  return <div className="player">
    <audio ref={audio} src={url || undefined} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
      onTimeUpdate={event => setTime(event.currentTarget.currentTime)}
      onDurationChange={event => { if (Number.isFinite(event.currentTarget.duration)) setLength(event.currentTarget.duration); }}/>
    <div className="wave">
      {(peaks.length ? peaks : Array<number>(BARS).fill(.15)).map((level, index) =>
        <i key={index} className={length && index / BARS < time / length ? "played" : url ? "" : "loading"} style={{ height: `${level * 100}%` }}/>)}
      <input type="range" min={0} max={length || 1} step={.1} value={time} disabled={!url} aria-label="Seek recording"
        onChange={event => seek(Number(event.target.value))}/>
    </div>
    <div className="controls">
      <span>{clock(time)}</span>
      <button className="icon-button" aria-label="Back 5 seconds" onClick={() => seek(time - 5)}><RotateCcw size={16}/></button>
      <button className="play" disabled={!url} aria-label={playing ? "Pause" : "Play"}
        onClick={() => { if (playing) audio.current?.pause(); else void audio.current?.play(); }}>
        {playing ? <Pause size={18}/> : <Play size={18}/>}</button>
      <button className="icon-button" aria-label="Forward 5 seconds" onClick={() => seek(time + 5)}><RotateCw size={16}/></button>
      <button className="ghost speed" onClick={() => {
        const next = speed === 2 ? 1 : speed + .5;
        setSpeed(next); if (audio.current) { audio.current.playbackRate = next; audio.current.defaultPlaybackRate = next; }
      }}>{speed}×</button>
      {url && <a className="icon-button" href={url} download={`${name}.mp3`} aria-label="Download recording" title="Download"><Download size={16}/></a>}
      <span>{length ? clock(length) : "–:––"}</span>
    </div>
  </div>;
}

export function CallDrawer({ id, workspace, timezone, close }: { id: string; workspace: string; timezone: string; close: () => void }) {
  const [call, setCall] = useState<Row>();
  const [error, setError] = useState("");
  const [find, setFind] = useState("");
  useEffect(() => {
    api<{ rows: Row[] }>(`/api/crm/calls?workspace=${workspace}&id=${id}`)
      .then(result => result.rows[0] ? setCall(result.rows[0]) : setError("Call unavailable."))
      .catch((failure: Error) => setError(failure.message));
  }, [id, workspace]);
  const conversation = turns(call?.transcript);
  const shown = conversation.filter(turn => turn.text.toLowerCase().includes(find.toLowerCase()));
  const captured = Object.entries((call?.extracted || {}) as Row)
    .filter(([, item]) => item !== "" && item != null && !/^(not provided|unknown|false)$/i.test(String(item)));
  return <Modal drawer title={call ? callerName(call) : "Call"} close={close}>
    {error && <p className="notice error">{error}</p>}
    {!call ? !error && <div className="card skeleton"/> : <>
      <div className="chips"><span>{display(call.started_at, "started_at", timezone)}</span><span>{value(call.channel)}</span>
        <span>{value(call.direction)}</span><span>{call.duration == null ? "—" : talkTime(Number(call.duration))}</span>
        <Sentiment value={call.sentiment}/></div>
      {call.recording_ready ? <Player src={`/api/calls/${id}/recording?workspace=${workspace}`} name={`call-${value(call.provider_id)}`}/>
        : <p className="muted">No recording is available for this conversation.</p>}
      {Boolean(call.summary) && <div className="insight"><h3><Sparkles size={15}/>Summary</h3><p>{value(call.summary)}</p></div>}
      {captured.length > 0 && <><h3>Captured from the conversation</h3><dl className="captured">{captured.map(([key, item]) =>
        <div key={key}><dt>{label(key)}</dt><dd>{display(item)}</dd></div>)}</dl></>}
      <div className="row"><h3 className="grow">Transcript</h3>
        {conversation.length > 3 && <div className="search small"><Search size={14}/><input value={find} placeholder="Find in transcript"
          aria-label="Find in transcript" onChange={event => setFind(event.target.value)}/></div>}</div>
      <div className="chat">{shown.map((turn, index) => <div key={index} className={turn.agent ? "bubble agent" : "bubble"}>
        <small>{turn.agent ? "AI agent" : "Caller"}</small>{turn.text}</div>)}
        {!shown.length && <p className="muted">{conversation.length ? "No matching lines." : "No transcript was captured."}</p>}</div>
      {Boolean(call.hangup_reason) && <p className="muted">Ended: {value(call.hangup_reason)}</p>}
      <LiveCall id={id} workspace={workspace}/>
    </>}
  </Modal>;
}
