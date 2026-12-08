import React, { useState } from "react";
import { api } from "./api";

interface Change { state:string; canDecide:boolean; snapshot?:string; digest?:string; summary?:string; checks?:string; patch?:string; }
const labels:Record<string,string> = {queued:"等待快照", working:"正在修改", review:"等候发布审批", approved:"已批准，等待发布", rejected:"已拒绝", published:"已发布", blocked:"需要处理", publishing:"发布中"};

export function FeedbackChange({id,state}:{id:string;state:string}):React.JSX.Element {
  const [change,setChange]=useState<Change>(), [error,setError]=useState(""), [busy,setBusy]=useState(false);
  async function load(action?:"approve"|"reject"|"retry") {
    setBusy(true); setError("");
    try {
      setChange(await api<Change>("/api/feedback/"+encodeURIComponent(id)+"/change", action ? {action,digest:change?.digest} : undefined));
    } catch(err) { setError(err instanceof Error ? err.message : "请求失败"); }
    finally { setBusy(false); }
  }
  return <section><p>自动修改 · {labels[change?.state ?? state]}</p><button type="button" disabled={busy} onClick={()=>void load()}>查看修改详情</button>
    {error && <p role="alert">{error}</p>}
    {change && <>
      {change.canDecide && <>{change.summary && <p>{change.summary}</p>}
        {change.snapshot && <p>修改前快照 <code>{change.snapshot}</code></p>}
        {change.checks && <p className="logos-feedback-description">{change.checks}</p>}
        {change.digest && <p>候选版本 <code>{change.digest}</code></p>}
        {change.patch && <details><summary>查看完整差异</summary><pre style={{maxHeight:"24rem",overflow:"auto"}}>{change.patch}</pre></details>}
        {change.state==="blocked" && <button type="button" disabled={busy} onClick={()=>void load("retry")}>重新快照并修改</button>}
        {change.state==="review" && <><button type="button" disabled={busy} onClick={()=>void load("approve")}>批准此版本并发布</button>
          <button type="button" disabled={busy} onClick={()=>void load("reject")}>拒绝此版本</button></>}
      </>}
    </>}
  </section>;
}
