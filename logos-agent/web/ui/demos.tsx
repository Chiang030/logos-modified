import { useEffect, useRef, useState, type ReactElement } from "react";
import { api, type Project } from "./api";

interface Demo { id: string; name: string; summary: string; limits: string; prompt: string; }
export function DemoDialog({ close, open }: { close: () => void; open: (project: Project) => void }): ReactElement {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const previous = document.activeElement, element = dialog.current;
    element?.showModal();
    return () => { element?.close(); if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, []);
  return <dialog ref={dialog} className="demo-dialog" aria-labelledby="demo-dialog-title" onCancel={event => { event.preventDefault(); close(); }}>
    <header><div><h1 id="demo-dialog-title">标准算例</h1><p>无人机模态 · 旋翼 CFD · ESP32 电路审查，创建个人演示项目。</p></div><button type="button" aria-label="关闭标准算例" onClick={close}>×</button></header>
    <DemoGallery open={open} />
  </dialog>;
}

export function DemoGallery({ open }: { open: (project: Project) => void }): ReactElement {
  const [demos, setDemos] = useState<Demo[]>([]), [error, setError] = useState(""), [busy, setBusy] = useState("");
  const [loading, setLoading] = useState(true), [attempt, setAttempt] = useState(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    let alive = true;
    setLoading(true); setError("");
    void api<{demos: Demo[]}>("/api/demos").then(value => { if (alive) setDemos(value.demos ?? []); }).catch(cause => { if (alive) setError(cause instanceof Error ? cause.message : "算例列表暂不可用"); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; mounted.current = false; };
  }, [attempt]);
  const create = async (id: string): Promise<void> => {
    setBusy(id); setError("");
    try { const result = await api<{project:Project}>("/api/demos", {id}); if (mounted.current) open(result.project); }
    catch (cause) { if (mounted.current) setError(cause instanceof Error ? cause.message : "算例导入失败"); }
    finally { if (mounted.current) setBusy(""); }
  };
  return <section className="logos-feedback"><h2>标准算例 · 已有真实运行证据</h2><p>创建个人副本以查看模型、报告和脚本；不会自动调用模型、运行求解器或消耗许可。重跑前请阅读验证边界。</p>
    {loading ? <p role="status">正在读取标准算例…</p> : null}
    {error ? <div><p role="alert">{error}</p>{!demos.length ? <button type="button" onClick={() => setAttempt(value => value + 1)}>重新加载算例</button> : null}</div> : null}
    {!loading && !error && !demos.length ? <p>暂无可用算例，请联系管理员检查示例资源包。</p> : null}
    <div className="logos-feedback-boards">{demos.map(demo => <article key={demo.id}><h3>{demo.name}</h3><p>{demo.summary}</p><p>{demo.limits}</p><details><summary>建议演示指令</summary><p>{demo.prompt}</p></details><button disabled={Boolean(busy)} onClick={() => void create(demo.id)}>{busy === demo.id ? "正在创建副本…" : "创建个人示例项目"}</button></article>)}</div>
  </section>;
}
