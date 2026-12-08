import { lazy, Suspense, useEffect, useRef, useState, type ReactElement } from "react";
import { binary } from "./api";

const ModelPreview = lazy(() => import("./model-preview").catch(() => ({ default: () => <div className="empty-note" role="alert">无法加载三维查看器，请刷新页面或下载原文件。</div> })));

export function CadPreview({ project, path }: { project: string; path: string }): ReactElement {
  const [data, setData] = useState<ArrayBuffer>(), [error, setError] = useState("");
  const [busy, setBusy] = useState(true), [cancelled, setCancelled] = useState(false), [attempt, setAttempt] = useState(0);
  const pending = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    const controller = new AbortController(); pending.current = controller;
    setData(undefined); setError(""); setCancelled(false); setBusy(true);
    // Defer until the effect survives StrictMode's setup/cleanup cycle. Opening
    // a preview must not start two expensive CAD conversions in development.
    const start = window.setTimeout(() => {
      void binary("/api/cad-preview", { project, path }, controller.signal).then(value => {
        if (!controller.signal.aborted && pending.current === controller) setData(value);
      }).catch(cause => {
        if (!controller.signal.aborted && pending.current === controller) setError(cause instanceof Error ? cause.message : "预览失败");
      }).finally(() => {
        if (!controller.signal.aborted && pending.current === controller) setBusy(false);
      });
    }, 0);
    return () => { window.clearTimeout(start); controller.abort(); if (pending.current === controller) pending.current = undefined; };
  }, [project, path, attempt]);
  const cancel = (): void => { pending.current?.abort(); pending.current = undefined; setBusy(false); setCancelled(true); };
  return data ? <Suspense fallback={<div className="empty-note" role="status">正在加载 3D 查看器…</div>}><ModelPreview path={path} project={project} stl={data} /></Suspense> : <div className="empty-note">
    <p role="status">{busy ? "正在生成 STEP 三维预览…" : cancelled ? "预览已取消" : "暂时无法显示此 STEP 文件"}</p>
    <p>只转换显示用网格，原始 STEP 文件不变。首次加载可能需要一些时间；支持 STEP/STP，最大 32 MiB，转换限时 60 秒。</p>
    {busy ? <button onClick={cancel}>取消预览</button> : <button onClick={() => setAttempt(value => value + 1)}>{cancelled ? "加载三维预览" : "重试预览"}</button>}
    {error ? <p role="alert">{error}</p> : null}
  </div>;
}
