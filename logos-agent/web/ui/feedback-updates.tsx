import { useEffect, useState, type ReactElement } from "react";
import { api } from "./api";

interface Update { id: string; kind: "bug" | "feature"; title: string; description: string; reporters: string[]; status: string; deployment: string; occurred: number | null; created: number; updated: number; }
interface Page { items: Update[]; hasMore: boolean; }
const status: Record<string,string> = { resolved: "已解决", partial: "部分解决", verification: "待验证", planned: "计划中" };
const deployment: Record<string,string> = { deployed: "已上线", source_only: "仅源码，未上线", not_applicable: "不涉及部署" };
export function FeedbackUpdates(): ReactElement {
  const [page,setPage] = useState<Page>(), [error,setError] = useState(""), [offset,setOffset] = useState(0), [revision,setRevision] = useState(0);
  useEffect(() => {
    let active = true; setPage(undefined); setError("");
    void api<Page>("/api/feedback/updates?" + new URLSearchParams({limit:"20",offset:String(offset)})).then(value => {
      if (!Array.isArray(value.items)) throw new Error("更新记录格式无效");
      if (active) setPage(value);
    }).catch(cause => {if(active)setError(cause instanceof Error ? cause.message : "读取失败，请重试");});
    return () => {active=false;};
  },[offset,revision]);
  return <section aria-label="更新与解决记录"><h3>更新与解决记录</h3><p>来源：维护补录。提出者按已确认信息登记，未知留空；不冒充用户提交，不计入反馈贡献榜。上线状态与解决状态分别记录。</p>
    <button type="button" onClick={()=>setRevision(value=>value+1)}>刷新更新记录</button>
    {error ? <p role="alert">{error}</p> : !page ? <p role="status">正在读取更新记录…</p> : null}
    {page?.items.map(item=><article key={item.id}><h4>{item.kind==="bug"?"问题":"需求"} · {item.title}</h4><p><strong>{status[item.status]??item.status}</strong> · {deployment[item.deployment]??item.deployment}</p>
      <p>提出者：{item.reporters.length ? item.reporters.join("、") : "—（待补充）"}</p>
      <p className="logos-feedback-description">{item.description}</p>
      <small>{item.occurred ? "解决/更新时间："+new Date(item.occurred).toLocaleString("zh-CN",{timeZone:"Asia/Shanghai"})+"（北京时间）" : "原始时间未登记，详见说明"} · 补录：{new Date(item.created).toLocaleDateString("zh-CN",{timeZone:"Asia/Shanghai"})}</small>
    </article>)}
    {page && !page.items.length ? <p>暂无更新记录</p> : null}
    <nav aria-label="更新记录分页"><button type="button" disabled={!page||!offset} onClick={()=>setOffset(value=>Math.max(0,value-20))}>上一页更新</button><span>第 {Math.floor(offset/20)+1} 页</span><button type="button" disabled={!page?.hasMore} onClick={()=>setOffset(value=>value+20)}>下一页更新</button></nav>
  </section>;
}
