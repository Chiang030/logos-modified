import { ImageAttachments, readImageFile, type DraftImage } from "./components/ImageAttachments";
import { attachmentMessage, type DraftFile } from "./components/attachment-draft";
import { SettingsPanel } from "./components/SettingsPanel";
import type { MemberIdentity } from "../../src/shared/members";
import { HistoryMenu } from "./components/HistoryMenu";
import { Fragment, memo, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import {
  ArrowUp,
  BrainCircuit,
  CheckCircle2,
  ChevronDown,
  Cpu,
  FileCode,
  Flame,
  History,
  Settings,
  Search,
  Sparkles,
  Terminal,
} from "lucide-react";
import fullLogo from "../../resources/logos_full_restored_transparent.png";
import iconLogo from "../../resources/logos_vscode_icon_512x512.png";
import type { ExtensionToWebviewMessage, ModelOption, RuntimeConfig, RuntimeStatus, SessionListEntry, ToolCallView } from "./protocol";
import { renderMarkdown } from "./markdown";
import {
  appendMessage,
  appendTool,
  maxTimelineOrder,
  restoreTimeline,
  settleTimeline,
  updateMessage,
  updateTool,
  type TimelineItem,
  type TimelineMessage,
} from "./timeline";

import { getHostBridge, type HostBridge } from "./hostBridge";

const quickPrompts = [
  { icon: <FileCode className="h-4 w-4 text-amber-400" />, title: "优化设计", desc: "探索更好的气动方案", detail: "分析设计参数、边界条件与减阻方向", prompt: "/optimize 请分析当前飞行器设计的气动性能，并给出优化建议。" },
  { icon: <Flame className="h-4 w-4 text-yellow-400" />, title: "运行仿真", desc: "检查网格与求解设置", detail: "根据当前项目准备仿真并检查运行条件", prompt: "/simulate 请检查当前项目的网格和求解设置，帮助我准备仿真。" },
  { icon: <Search className="h-4 w-4 text-sky-400" />, title: "分析原理", desc: "理解流动与计算结果", detail: "解释激波、流场变化及其对性能的影响", prompt: "请结合当前项目解释流场、激波变化及其对气动性能的影响。" },
  { icon: <Search className="h-4 w-4 text-teal-400" />, title: "全局扫描软件", desc: "查找本机已安装的软件", detail: "扫描各磁盘，自动更新设置中的软件路径", action: "scan" },
];

export function App({ host = getHostBridge(), web = false }: { host?: HostBridge; web?: boolean } = {}): ReactElement {
  const vscode = host;
  const [extensionVersion, setExtensionVersion] = useState<string>();
  const [status, setStatus] = useState<RuntimeStatus>("idle");
  const [statusDetail, setStatusDetail] = useState<string>();
  const [runtimeConfig, setRuntimeConfig] = useState<RuntimeConfig>({ models: [], thinkingLevels: [] });
  const [timeline, setTimeline] = useState<TimelineItem[]>([]);
  const [sessions, setSessions] = useState<SessionListEntry[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string>();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [softwareRequested, setSoftwareRequested] = useState(0);
  const [scanning, setScanning] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [thinkingOpen, setThinkingOpen] = useState(false);
  const [images, setImages] = useState<DraftImage[]>([]);
  const [files, setFiles] = useState<DraftFile[]>([]);
  const draftFiles = useRef<DraftFile[]>([]);
  const fileSources = useRef(new Map<string, File>());
  const fileUploads = useRef(new Map<string, AbortController>());
  const fileSequence = useRef(0);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const [readingImages, setReadingImages] = useState(false);
  const updateFiles = (value: DraftFile[]): void => { draftFiles.current = value; setFiles(value); };
  const pendingImageSend = useRef(false);
  const sendSequence = useRef(0), pendingDraftRequest = useRef<number | undefined>(undefined);
  const preserveDraftOnReset = useRef(false);
  const imageReads = useRef(0);
  const draftEpoch = useRef(0);
  const draftImages = useRef(images);
  draftImages.current = images;
  const clearImageDraft = (): void => {
    draftEpoch.current++; imageReads.current = 0; setReadingImages(false);
    draftImages.current = []; setImages([]); pendingImageSend.current = false; pendingDraftRequest.current = undefined;
    for (const controller of fileUploads.current.values()) controller.abort();
    fileUploads.current.clear(); fileSources.current.clear(); updateFiles([]);
    dragDepth.current = 0; setDragging(false);
  };
  const [inputValue, setInputValue] = useState("");
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [diagnostics, setDiagnostics] = useState<string[]>([]);
  const [diagnosticsVisible, setDiagnosticsVisible] = useState(true);
  const [waiting, setWaiting] = useState(false);
  const [member, setMember] = useState<MemberIdentity>();
  const [sending, setSending] = useState(false);
  const lastActivity = useRef(Date.now());
  const followScroll = useRef(true);
  const orderRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const busy = scanning || loading || status === "starting" || status === "running" || status === "stopping";
  const running = status === "running";
  const thinkingLabel = runtimeConfig.thinkingLevels.length <= 1 && runtimeConfig.activeModel?.reasoning !== true
    ? "思考能力未启用（模型设置）" : formatThinking(runtimeConfig.thinkingLevel);
  const hasConversation = timeline.some((item) => item.kind === "tool" || item.value.text.trim().length > 0 || (item.kind === "message" && item.value.status === "streaming"));
  // 底部切换器按 API 配置分组展示全部已保存连接的模型。
  const modelGroups = useMemo(() => {
    const groups: Array<{ key: string; name: string; models: ModelOption[] }> = [];
    const byKey = new Map<string, { name: string; models: ModelOption[] }>();
    for (const model of runtimeConfig.models) {
      const key = model.connectionId ?? model.provider;
      let group = byKey.get(key);
      if (!group) {
        group = { name: model.connectionName || model.provider, models: [] };
        byKey.set(key, group);
        groups.push({ key, name: group.name, models: group.models });
      }
      group.models.push(model);
    }
    return groups;
  }, [runtimeConfig.models]);

  useEffect(() => {
    const onMessage = (event: MessageEvent<ExtensionToWebviewMessage>): void => {
      const message = event.data;
      lastActivity.current = Date.now(); setWaiting(false);
      switch (message.type) {
        case "software/scanning": setScanning(true); break;
        case "software/result":
        case "software/error": setScanning(false); break;
        case "identity/loaded": setMember(message.identity.selected); break;
        case "identity/required": setSending(false); setSettingsOpen(true); break;
        case "identity/error": setSending(false); break;
        case "extension/info": setExtensionVersion(message.version); break;
        case "session/loading": setLoading(message.loading); break;
        case "runtime/status": setStatus(message.status); setStatusDetail(message.detail); break;
        case "runtime/config": setRuntimeConfig(message.config); break;
        case "runtime/warning": setStatusDetail(message.message); setDiagnostics((current) => current.includes(message.message) ? current : [...current, message.message]); setDiagnosticsVisible(true); break;
        case "runtime/error": pendingImageSend.current = false; pendingDraftRequest.current = undefined; setSending(false); setError(message.message); setDiagnostics((current) => current.includes(message.message) ? current : [...current, message.message]); setDiagnosticsVisible(true); if (message.fatal !== false) setStatus("error"); break;
        case "session/list": setSessions(message.sessions); setActiveSessionId(message.activeSessionId); break;
        case "session/reset":
          if (!preserveDraftOnReset.current) clearImageDraft();
          preserveDraftOnReset.current = false;
          setTimeline([]); setError(undefined); break;
        case "session/restore": {
          const restored = restoreTimeline(message.messages, message.tools ?? []);
          orderRef.current = maxTimelineOrder(restored);
          setTimeline(restored);
          break;
        }
        case "message/user": setSending(false); setInputValue((value) => value.trim() === message.text ? "" : value); setTimeline((current) => appendMessage(current, { id: message.id, role: "user", text: message.text, userName: message.userName, status: "complete" }, nextOrder(orderRef))); break;
        case "message/started": setTimeline((current) => current.some((item) => item.kind === "message" && item.value.id === message.id) ? current : appendMessage(current, { id: message.id, role: "assistant", text: "", status: "streaming" }, nextOrder(orderRef))); break;
        case "message/text_delta": setTimeline((current) => updateMessage(current, message.id, (item) => ({ ...item, text: item.text + message.delta }), nextOrder(orderRef))); break;
        case "message/completed": setTimeline((current) => updateMessage(current, message.id, (item) => ({ ...item, text: message.text, status: message.isError ? "error" : "complete" }), nextOrder(orderRef))); break;
        case "tool/started": setTimeline((current) => updateTool(current, message.tool, nextOrder(orderRef))); break;
        case "tool/updated":
        case "tool/completed": setTimeline((current) => updateTool(current, message.tool, nextOrder(orderRef))); break;
        case "run/settled": setStatus(message.outcome === "interrupted" ? "error" : "ready"); setTimeline((current) => settleTimeline(current, message.outcome ?? (message.aborted ? "aborted" : "completed"))); break;
      }
    };
    const unsubscribe = host.subscribe((message) => onMessage({ data: message } as MessageEvent<ExtensionToWebviewMessage>));
    vscode.postMessage({ type: "webview/ready" });
    return unsubscribe;
  }, [host]);

  useEffect(() => {
    if (followScroll.current && !window.getSelection()?.toString()) scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [timeline]);
  useEffect(() => {
    const timer = window.setInterval(() => setWaiting(running && Date.now() - lastActivity.current > 30_000), 5000);
    return () => window.clearInterval(timer);
  }, [running]);

  useEffect(() => {
    if (!historyOpen) return;
    const onPointerDown = (event: MouseEvent): void => { if (event.target instanceof Element && !event.target.closest(".history-menu-wrap")) setHistoryOpen(false); };
    const onKeyDown = (event: KeyboardEvent): void => { if (event.key === "Escape") setHistoryOpen(false); };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => { document.removeEventListener("mousedown", onPointerDown); document.removeEventListener("keydown", onKeyDown); };
  }, [historyOpen]);

  useEffect(() => {
    clearImageDraft(); preserveDraftOnReset.current = false;
    return () => { draftEpoch.current++; for (const controller of fileUploads.current.values()) controller.abort(); fileUploads.current.clear(); fileSources.current.clear(); };
  }, [host]);
  const addImages = async (files: File[]): Promise<void> => {
    if (!files.length || pendingImageSend.current) return;
    const epoch = draftEpoch.current;
    imageReads.current++; setReadingImages(true);
    try {
      if (files.length > 4) throw new Error("每次最多选择 4 张图片");
      const added = await Promise.all(files.map(readImageFile));
      if (epoch !== draftEpoch.current) return;
      const next = [...draftImages.current, ...added];
      if (next.length > 4 || next.reduce((sum, image) => sum + image.data.length * 3 / 4, 0) > 8 * 1024 * 1024) throw new Error("最多 4 张图片，总大小不超过 8 MiB");
      draftImages.current = next; setImages(next);
    } catch (error) { if (epoch === draftEpoch.current) setError(error instanceof Error ? error.message : "图片读取失败"); }
    finally { if (epoch === draftEpoch.current) { imageReads.current--; setReadingImages(imageReads.current > 0); } }
  };
  const uploadFile = async (id: string): Promise<void> => {
    const file = fileSources.current.get(id); if (!file || !host.uploadAttachment || fileUploads.current.has(id)) return;
    const epoch = draftEpoch.current, controller = new AbortController();
    fileUploads.current.set(id, controller);
    updateFiles(draftFiles.current.map(item => item.id === id ? { ...item, status: "uploading", error: undefined } : item));
    try {
      const uploaded = await host.uploadAttachment(file, controller.signal);
      if (epoch !== draftEpoch.current || controller.signal.aborted || fileUploads.current.get(id) !== controller) return;
      updateFiles(draftFiles.current.map(item => item.id === id ? { ...item, ...uploaded, status: "ready" } : item));
    } catch (cause) {
      if (epoch === draftEpoch.current && !controller.signal.aborted) updateFiles(draftFiles.current.map(item => item.id === id ? { ...item, status: "error", error: cause instanceof Error ? cause.message : "上传失败，请重试" } : item));
    } finally { if (fileUploads.current.get(id) === controller) fileUploads.current.delete(id); }
  };
  const removeFile = (id: string): void => {
    fileUploads.current.get(id)?.abort(); fileUploads.current.delete(id); fileSources.current.delete(id);
    updateFiles(draftFiles.current.filter(item => item.id !== id));
  };
  const addAttachments = async (selected: File[]): Promise<void> => {
    if (!web || !selected.length || pendingDraftRequest.current !== undefined) return;
    const pictures: File[] = [], documents: {id:string;file:File}[] = [], rejected: string[] = [];
    for (const file of selected) {
      if (file.webkitRelativePath) { rejected.push("文件夹请从左侧文件面板上传"); continue; }
      if (["image/png", "image/jpeg", "image/webp"].includes(file.type)) { pictures.push(file); continue; }
      if (draftFiles.current.length >= 8) { rejected.push("每条消息最多添加 8 个文件"); continue; }
      if (!host.uploadAttachment) { rejected.push("当前宿主尚不支持文件附件"); continue; }
      if (!file.size || file.size > 64 * 1024 * 1024) { rejected.push(file.name + "：文件须非空且不超过 64 MiB"); continue; }
      if (draftFiles.current.reduce((sum,item) => sum + item.size, 0) + file.size > 128 * 1024 * 1024) { rejected.push("本条消息的文件附件总大小不能超过 128 MiB"); continue; }
      const id = "file-" + (++fileSequence.current); fileSources.current.set(id, file);
      updateFiles([...draftFiles.current, { id, name: file.name, size: file.size, status: "uploading" }]); documents.push({id,file});
    }
    if (rejected.length) setError([...new Set(rejected)].join("；"));
    if (pictures.length) void addImages(pictures);
    for (const {id} of documents) { if (fileSources.current.has(id)) await uploadFile(id); }
  };
  useEffect(() => {
    if (!web) return;
    const preventNavigation = (event: DragEvent): void => { if (Array.from(event.dataTransfer?.types ?? []).includes("Files")) event.preventDefault(); };
    const resetDrag = (): void => { dragDepth.current = 0; setDragging(false); };
    window.addEventListener("dragover", preventNavigation); window.addEventListener("drop", preventNavigation);
    window.addEventListener("drop", resetDrag); window.addEventListener("dragend", resetDrag); window.addEventListener("blur", resetDrag);
    return () => { window.removeEventListener("dragover", preventNavigation); window.removeEventListener("drop", preventNavigation); window.removeEventListener("drop", resetDrag); window.removeEventListener("dragend", resetDrag); window.removeEventListener("blur", resetDrag); };
  }, [web]);
  useEffect(() => {
    if (!web) return;
    const attach = (event: Event): void => {
      const detail = (event as CustomEvent<{host?:unknown;file?:unknown}>).detail;
      if (detail?.host === host && detail.file instanceof File) void addAttachments([detail.file]);
    };
    const accepted = (event: Event): void => {
      const detail = (event as CustomEvent<{host?:unknown;draftRequest?:number}>).detail;
      if (detail?.host !== host || detail.draftRequest !== pendingDraftRequest.current) return;
      clearImageDraft(); setInputValue(""); setSending(false);
    };
    const changing = (event: Event): void => {
      const detail = (event as CustomEvent<{host?:unknown;preserveDraft?:boolean}>).detail;
      if (detail?.host !== host) return;
      preserveDraftOnReset.current = detail.preserveDraft === true;
      if (!preserveDraftOnReset.current) { clearImageDraft(); setSending(false); }
    };
    window.addEventListener("logos-attach-image", attach);
    window.addEventListener("logos-chat-accepted", accepted);
    window.addEventListener("logos-session-changing", changing);
    return () => { window.removeEventListener("logos-attach-image", attach); window.removeEventListener("logos-chat-accepted", accepted); window.removeEventListener("logos-session-changing", changing); };
  }, [web, host]);

  const send = (): void => {
    const raw = inputValue.trim() || (web && images.length ? "请分析所附图片。" : "");
    if ((!raw && !files.length) || readingImages || files.some(file => file.status !== "ready") || scanning || sending || loading || status === "starting" || status === "stopping") return;
    let text: string;
    try { text = attachmentMessage(raw, draftFiles.current); if (text.length > 20000) throw new Error("消息与附件引用过长，请缩短文字后发送"); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "附件尚未就绪"); return; }
    if (!member) { setSettingsOpen(true); return; }
    followScroll.current = true;
    setSending(true);
    setError(undefined);
    pendingImageSend.current = web && (images.length > 0 || files.length > 0);
    const draftRequest = ++sendSequence.current; pendingDraftRequest.current = draftRequest;
    vscode.postMessage({ type: "chat/send", text, ...(web ? { images, draftRequest } : {}) });
  };

  return (
    <div className="logos-shell flex h-screen w-full flex-col overflow-hidden border-r border-[#262626] font-sans text-[#e5e7eb]"
      onDragEnter={event => { if (web && Array.from(event.dataTransfer.types).includes("Files")) { event.preventDefault(); dragDepth.current++; setDragging(true); } }}
      onDragOver={event => { if (web && Array.from(event.dataTransfer.types).includes("Files")) { event.preventDefault(); event.dataTransfer.dropEffect = sending || loading ? "none" : "copy"; } }}
      onDragLeave={event => { if (web && Array.from(event.dataTransfer.types).includes("Files")) { dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false); } }}
      onDrop={event => {
        if (!web || !Array.from(event.dataTransfer.types).includes("Files")) return;
        event.preventDefault(); event.stopPropagation(); dragDepth.current = 0; setDragging(false);
        if (sending || loading) { setError("请等待当前提交完成后再添加附件"); return; }
        const items = Array.from(event.dataTransfer.items);
        if (items.some(item => item.webkitGetAsEntry?.()?.isDirectory)) { setError("暂不支持将文件夹拖入消息，请使用左侧的文件夹上传"); return; }
        void addAttachments(Array.from(event.dataTransfer.files));
      }}
      onClick={(event) => {
      const anchor = (event.target as Element).closest?.(".markdown-content a");
      if (anchor) { event.preventDefault(); const href = anchor.getAttribute("href"); if (href) vscode.postMessage({ type: "link/open", href }); }
    }}>
      {web && dragging ? <div className="logos-drop-overlay" role="status"><div><strong>{sending || loading ? "请等待当前提交完成" : "松开即可添加附件"}</strong><span>图片可预览编辑，文档和模型文件自动上传并引用</span></div></div> : null}
      <header className="z-20 flex h-9 shrink-0 items-center justify-between border-b border-[#262626] bg-[#131313] px-3">
        <div className="flex min-w-0 items-center"><img className="h-7 w-auto max-w-[180px] object-contain object-left" src={fullLogo} alt="LOGOS Aircraft Design and Simulation Agent" /></div>
        <div className="history-menu-wrap relative flex items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-full border border-[#2b2b2b] bg-[#1c1c1c] px-2 py-0.5 font-mono text-[10px] text-[#9ca3af]" title={error || statusDetail}><span className={`h-1.5 w-1.5 rounded-full ${status === "error" ? "bg-red-400" : status === "ready" ? "bg-emerald-400" : "animate-pulse bg-sky-400"}`} /><span className="tracking-wide">{statusLabel(status)}</span><span className="text-[#525252]">•</span><span className="text-[#737373]">MACH-SYS</span></div>
          <button type="button" className="flex h-7 w-7 items-center justify-center rounded text-[#9ca3af]" title="LOGOS 设置" aria-label="LOGOS 设置" onClick={() => web ? host.postMessage({ type: "settings/load" }) : setSettingsOpen((value) => !value)}><Settings className="h-3.5 w-3.5" /></button>
          <button type="button" className="flex h-7 w-7 items-center justify-center rounded text-[#9ca3af] transition-colors hover:bg-[#262626] hover:text-white" title="Session History" aria-label="Session History" aria-expanded={historyOpen} onClick={() => setHistoryOpen((open) => !open)}><History className="h-3.5 w-3.5" /></button>
          {historyOpen ? <HistoryMenu sessions={sessions} active={activeSessionId} busy={busy} post={(message) => { if (message.type === "session/select" || message.type === "session/new") clearImageDraft(); vscode.postMessage(message); if (message.type !== "session/rename") setHistoryOpen(false); }} /> : null}
        </div>
      </header>
      {diagnostics.length > 0 && diagnosticsVisible ? <details className="error-card" open>
        <summary><span>运行诊断（{diagnostics.length}）</span><button type="button" aria-label="关闭运行诊断" title="关闭" onClick={(event) => { event.preventDefault(); event.stopPropagation(); setDiagnosticsVisible(false); }}>×</button></summary>
        <div className="diagnostic-list">{diagnostics.map((detail, index) => <div key={`${detail}-${index}`} className="diagnostic-item"><pre>{detail}</pre><div><button type="button" onClick={() => void navigator.clipboard.writeText(detail)}>复制详情</button><button type="button" onClick={() => vscode.postMessage({ type: "diagnostics/open" })}>查看日志</button></div></div>)}</div>
      </details> : null}
      {loading ? <p role="status">正在恢复会话…</p> : waiting ? <p role="status">仍在等待模型或工具输出，可随时停止。</p> : null}

      {!web && <SettingsPanel softwareRequested={softwareRequested} open={settingsOpen} busy={busy} onOpen={() => setSettingsOpen(true)} onClose={() => setSettingsOpen(false)} post={(message) => vscode.postMessage(message)} />}
      <main hidden={settingsOpen} className="custom-scrollbar flex-1 overflow-x-hidden overflow-y-auto px-3 py-3" ref={scrollRef} onScroll={(event) => { const node = event.currentTarget; followScroll.current = node.scrollHeight - node.scrollTop - node.clientHeight < 48; }}>{!hasConversation ? <EmptyState web={web} onPrompt={setInputValue} version={extensionVersion} busy={busy} onScan={() => { setScanning(true); setSoftwareRequested((value) => value + 1); if (!web) setSettingsOpen(true); vscode.postMessage({ type: "software/scan" }); }} /> : <div className="space-y-3 font-sans" aria-live="polite">{timeline.map((item) => item.kind === "message" ? <MessageItem key={`message-${item.value.id}`} message={item.value} /> : <ToolItem key={`tool-${item.value.id}`} tool={item.value} />)}</div>}</main>

      <footer hidden={settingsOpen} className="control-footer shrink-0 space-y-2 border-t border-[#262626] bg-[#131313] px-0 py-2">
        <button type="button" className="px-2.5 text-[11px] text-[#9ca3af]" onClick={() => web ? host.postMessage({ type: "identity/load" }) : setSettingsOpen(true)}>使用者：{member?.name ?? "添加或选择姓名"}</button>
        <div className="relative rounded-lg border border-[#2b2b2b] bg-[#1a1a1a] transition-all focus-within:border-sky-500/70 focus-within:ring-1 focus-within:ring-sky-500/30"><textarea onPaste={event => { if (!web || sending || readingImages) return; const files = Array.from(event.clipboardData.items).filter(item => item.kind === "file" && item.type.startsWith("image/")).map(item => item.getAsFile()).filter((file): file is File => file !== null); if (files.length) { event.preventDefault(); void addAttachments(files); } }} value={inputValue} onChange={(event) => setInputValue(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); send(); } }} placeholder="输入设计问题或仿真需求…" rows={2} className="w-full resize-none bg-transparent px-2.5 py-2 font-sans text-xs text-white outline-none placeholder-[#555]" aria-label="Message LOGOS" /></div>
        {web ? <ImageAttachments images={images} files={files} disabled={sending || loading} onChange={value => { draftImages.current = value; setImages(value); }} onFiles={selected => void addAttachments(selected)} onRemoveFile={removeFile} onRetryFile={id => void uploadFile(id)} onPreviewFile={path => host.postMessage({ type: "link/open", href: path })} /> : null}
        {error ? <p role="alert">{error}</p> : null}
        <div className="control-dock flex items-center justify-between gap-2"><div className="control-meta flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <div className="control-picker relative min-w-0 max-w-full"><PickerButton label={runtimeConfig.activeModel?.name || runtimeConfig.activeModel?.id || "选择模型"} icon={<Cpu className="h-3 w-3 shrink-0 text-sky-400" />} open={modelOpen} disabled={busy} onClick={() => { setModelOpen((open) => !open); setThinkingOpen(false); }} />{modelOpen ? <div className="absolute bottom-8 left-0 z-50 max-h-72 w-56 max-w-[calc(100vw-16px)] overflow-y-auto rounded-lg border border-[#2e2e32] bg-[#1c1c1e] py-1 font-mono text-[11px] shadow-2xl">{runtimeConfig.models.length === 0
            ? <button type="button" className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-sky-400 hover:bg-[#2a2a2e]" onClick={() => { setModelOpen(false); if (web) host.postMessage({ type: "settings/load" }); else setSettingsOpen(true); }}><span aria-hidden="true">＋</span> {web ? "尚未配置 API，查看设置" : "尚未配置 API，点击新建"}</button>
            : modelGroups.map((group) => <Fragment key={group.key}>
              <div className="px-2.5 pb-0.5 pt-1.5 text-[9px] uppercase tracking-wider text-[#636366]">{group.name}</div>
              {group.models.map((model) => { const selected = model.provider === runtimeConfig.activeModel?.provider && model.id === runtimeConfig.activeModel?.id; return <button type="button" key={`${model.provider}/${model.id}`} className={`flex w-full items-center justify-between px-2.5 py-1.5 text-left hover:bg-[#2a2a2e] ${selected ? "bg-[#222226] font-bold text-sky-400" : "text-[#a1a1aa]"}`} onClick={() => { vscode.postMessage({ type: "model/select", provider: model.provider, modelId: model.id }); setModelOpen(false); }}>{model.name || model.id}{selected ? <CheckCircle2 className="h-3 w-3" /> : null}</button>; })}
            </Fragment>)}</div> : null}</div>
          <div className="control-picker relative min-w-0 max-w-full"><PickerButton label={thinkingLabel} icon={<BrainCircuit className="h-3 w-3 shrink-0 text-sky-400" />} open={thinkingOpen} disabled={busy || runtimeConfig.thinkingLevels.length === 0} onClick={() => { setThinkingOpen((open) => !open); setModelOpen(false); }} />{thinkingOpen ? <div className="absolute bottom-8 left-0 z-50 w-36 max-w-[calc(100vw-16px)] rounded-lg border border-[#2e2e32] bg-[#1c1c1e] py-1 font-mono text-[11px] shadow-2xl">{runtimeConfig.thinkingLevels.map((level) => <button type="button" key={level} className={`flex w-full items-center justify-between px-2.5 py-1.5 text-left hover:bg-[#2a2a2e] ${level === runtimeConfig.thinkingLevel ? "bg-[#222226] font-bold text-sky-400" : "text-[#a1a1aa]"}`} onClick={() => { vscode.postMessage({ type: "thinking/select", level }); setThinkingOpen(false); }}>{formatThinking(level)}{level === runtimeConfig.thinkingLevel ? <CheckCircle2 className="h-3 w-3" /> : null}</button>)}</div> : null}</div>
          <div className="control-context flex min-w-0 items-center gap-1.5 font-mono text-[10px] text-[#737373]"><span>Context:</span><span className="min-w-0 truncate font-semibold text-[#a1a1aa]">{formatContext(runtimeConfig.contextUsage)}</span><div className="h-1.5 w-10 shrink-0 overflow-hidden rounded-full bg-[#262626]"><div className="h-full rounded-full bg-sky-400 transition-all duration-500" style={{ width: `${clampPercent(runtimeConfig.contextUsage?.percent)}%` }} /></div><span className="shrink-0 text-[9px] text-[#636366]">{formatPercent(runtimeConfig.contextUsage?.percent)}</span></div>
        </div><button type="button" onClick={(inputValue.trim() || images.length || files.length) ? send : () => vscode.postMessage({ type: "chat/abort" })} disabled={readingImages || files.some(file => file.status !== "ready") || scanning || sending || loading || status === "starting" || status === "stopping" || (!inputValue.trim() && !images.length && !files.length && !running)} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-sky-500 font-bold text-black shadow-[0_0_10px_rgba(56,189,248,0.3)] transition-all hover:bg-sky-400 active:scale-95" title={(inputValue.trim() || images.length || files.length) ? "Send" : running ? "Stop" : "Send"} aria-label={(inputValue.trim() || images.length || files.length) ? "Send" : running ? "Stop" : "Send"}>{running && !inputValue.trim() && !images.length && !files.length ? <span className="text-sm">■</span> : <ArrowUp className="h-4 w-4 stroke-[2.5]" />}</button></div>
      </footer>
    </div>
  );
}

function EmptyState({ onPrompt, version, busy, onScan, web = false }: { web?: boolean; onPrompt: (value: string) => void; version?: string; busy: boolean; onScan: () => void }): ReactElement {
  return <div className="logos-empty-state relative flex h-full flex-col justify-between py-2 font-sans">
    <div className="logos-background-orbit" aria-hidden="true" />
    <div className="relative z-10 mt-6 flex flex-col items-center text-center">
      <div className="logos-empty-mark relative mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-[#2a2a2c] bg-[#1b1b1c] p-0.5 shadow-inner shadow-black/50"><img className="h-9 w-9 object-contain" src={iconLogo} alt="" /></div>
      <div className="mb-1 flex items-center gap-2">
        <h1 className="text-sm font-semibold text-white">LOGOS 设计与仿真助手</h1>
        {version ? <span aria-label={web ? "核心版本" : "插件版本"} className="rounded border border-sky-800/60 bg-sky-950/70 px-1.5 py-0.5 text-[10px] text-sky-400">v{version}</span> : null}
      </div>
      <p className="mb-1 text-[11px] font-medium text-[#a0a7b4]">飞行器设计 · 工程仿真 · 智能协作</p>
      <p className="max-w-[280px] text-[11px] text-[#687386]">从设计分析、仿真准备或软件扫描开始。</p>
    </div>
    <div className="relative z-10 my-4 space-y-1.5">
      <div className="mb-1 flex items-center justify-between px-1">
        <span className="text-[10px] text-[#76839a]">快捷开始</span>
        <span className="flex items-center gap-1 text-[10px] text-sky-400"><Sparkles className="h-2.5 w-2.5" /> 设计与仿真</span>
      </div>
      {quickPrompts.map((original) => { const item = web && original.action === "scan" ? { ...original, title: "服务器软件", desc: "查看可用的仿真工具", detail: "软件路径由管理员统一维护" } : original; return <button type="button" key={item.title} disabled={item.action === "scan" && busy}
        onClick={() => item.action === "scan" ? onScan() : onPrompt(item.prompt!)}
        className="group flex w-full cursor-pointer items-start gap-2.5 rounded-lg border border-[#273044] bg-[#151b29]/90 p-2 text-left shadow-[0_8px_24px_rgba(0,0,0,.18)] transition-all hover:border-sky-400/60 hover:bg-[#1c2940]">
        <span className="mt-0.5 shrink-0 rounded bg-[#202c42] p-1 group-hover:bg-[#263b5a]">{item.icon}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-xs leading-relaxed text-[#dbe6f6]"><span className="font-semibold text-sky-400">{item.title}</span><span className="ml-2 text-[11px]">{item.desc}</span></span>
          <span className="mt-0.5 block text-[10px] leading-relaxed text-[#8492a8]">{item.detail}</span>
        </span>
      </button>; })}
    </div>
    <div className="relative z-10 flex flex-wrap items-center justify-center gap-3 rounded-lg border border-[#273044] bg-[#101827]/85 p-2 text-[10px] text-[#8190a7]">
      <span><kbd className="rounded bg-[#26344c] px-1.5 py-0.5 text-[9px] text-white">Enter</kbd> 发送</span>
      <span><kbd className="rounded bg-[#26344c] px-1.5 py-0.5 text-[9px] text-white">Shift + Enter</kbd> 换行</span>
    </div>
  </div>;
}

const MessageItem = memo(function MessageItem({ message }: { message: TimelineMessage }): ReactElement | null {
  const rendered = useMemo(() => message.text ? renderMarkdown(message.text) : "", [message.text]);
  if (message.role === "system" || message.role === "tool") return null;
  if (!message.text && message.status !== "streaming") return null;
  return <article className="timeline-entry space-y-1"><div className="flex items-center gap-2 font-mono text-[11px] text-[#737373]"><span className="font-semibold text-white">{message.role === "user" ? message.userName || "未登记用户" : "LOGOS"}</span><span>•</span><span title={message.status === "complete" ? "仅表示本条回复结束，不代表仿真通过" : undefined}>{message.status === "complete" ? (message.role === "user" ? "已发送" : "回复已结束") : message.status}</span></div><div className="rounded-lg border border-[#242426] bg-[#141416] p-3 text-xs leading-relaxed text-[#e5e7eb] markdown-content">{message.text ? <div dangerouslySetInnerHTML={{ __html: rendered }} /> : <span className="animate-pulse text-sky-400">▋</span>}</div></article>;
});

const ToolItem = memo(function ToolItem({ tool }: { tool: ToolCallView }): ReactElement {
  const output = typeof tool.output === "string" ? renderMarkdown(tool.output) : undefined;
  return <details className="timeline-entry rounded border border-[#262626] bg-[#151515] font-mono text-[10px]"><summary className="flex min-h-7 cursor-pointer list-none items-center gap-2 px-2.5 py-1.5 text-[#a3a3a3]"><Terminal className="h-3 w-3 text-sky-400" /><span className="truncate text-white">{tool.name}</span><span className={`ml-auto rounded px-1.5 py-0.5 text-[9px] ${["error", "interrupted", "aborted"].includes(tool.status) ? "bg-red-950/40 text-red-400" : tool.status === "running" ? "bg-sky-950/50 text-sky-400" : "bg-emerald-950/40 text-emerald-400"}`}>{tool.status}</span>{tool.durationMs !== undefined ? <span className="text-[#525252]">{tool.durationMs} ms</span> : null}<ChevronDown className="h-3 w-3 text-[#525252]" /></summary><div className="space-y-2 border-t border-[#262626] p-2.5 text-[#a3a3a3]">{tool.args !== undefined ? <div><div className="mb-1 text-[#737373]">Arguments</div><pre className="overflow-x-auto whitespace-pre-wrap">{formatValue(tool.args)}</pre></div> : null}<div><div className="mb-1 text-[#737373]">Output</div>{tool.output === undefined ? <pre className="overflow-x-auto whitespace-pre-wrap">Waiting for output…</pre> : output ? <div className="markdown-content tool-output" dangerouslySetInnerHTML={{ __html: output }} /> : <pre className="overflow-x-auto whitespace-pre-wrap">{formatValue(tool.output)}</pre>}</div></div></details>;
});

function PickerButton({ label, icon, open, disabled, onClick }: { label: string; icon: ReactElement; open: boolean; disabled: boolean; onClick: () => void }): ReactElement {
  return <button type="button" className={`picker-button flex min-w-0 max-w-full items-center gap-1.5 rounded border border-[#2e2e2e] bg-[#1c1c1c] px-2 py-1 font-mono text-[11px] text-[#d1d5db] transition-colors hover:bg-[#252525] ${open ? "bg-[#252525]" : ""}`} onClick={onClick} disabled={disabled} aria-expanded={open}>{icon}<span className="min-w-0 max-w-[150px] truncate">{label}</span><ChevronDown className="h-3 w-3 shrink-0 text-[#737373]" /></button>;
}

function formatValue(value: unknown): string { if (typeof value === "string") return value; if (value === undefined || value === null) return ""; try { return JSON.stringify(value, null, 2) ?? ""; } catch { return String(value); } }
function statusLabel(status: RuntimeStatus): string { switch (status) { case "ready": return "AGENT CONNECTED"; case "running": return "AGENT RUNNING"; case "starting": return "AGENT STARTING"; case "stopping": return "AGENT STOPPING"; case "error": return "AGENT ERROR"; default: return "AGENT OFFLINE"; } }
function formatThinking(level?: string): string { return level ? level[0].toUpperCase() + level.slice(1) : "Thinking unavailable"; }
function formatContext(usage: RuntimeConfig["contextUsage"]): string { if (!usage) return "—"; const tokens = usage.tokens == null ? "—" : `${Math.round(usage.tokens / 1000)}k`; return `${tokens} / ${Math.round(usage.contextWindow / 1000)}k`; }
function formatPercent(percent?: number | null): string { return percent == null ? "0%" : `${Math.round(clampPercent(percent))}%`; }
function clampPercent(percent?: number | null): number { return Math.max(0, Math.min(100, percent ?? 0)); }
function nextOrder(orderRef: { current: number }): number { orderRef.current += 1; return orderRef.current; }

export const LogosExtensionPanel = App;
export default App;
