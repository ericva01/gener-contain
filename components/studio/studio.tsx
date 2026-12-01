"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { catalogList, nodeCatalog, nodeGroups, providerDefaults, type CloudProvider } from "@/config/node-catalog";
import { buildModel, generateGraphFiles, publicPorts } from "@/generators/graph";
import { createTracer, type FileTrace } from "@/generators/graph/trace";
import { isStore } from "@/generators/graph/stores";
import { downloadBlob, downloadFile } from "@/lib/download-file";
import { downloadZip } from "@/lib/download-zip";
import {
  GRAPH_STORAGE_KEY, GRID_SIZE, addNode, canConnect, cellTaken, connectionRules, edgeFlow, emptyGraph, graphTemplates, inBounds, lintGraph,
  parseGraph, removeNode, serviceName, uniqueName, updateNode,
} from "@/lib/graph";
import type { GraphNode, InfraGraph, NodeKind } from "@/types/graph";
import { nodeGlyph, type Glyph } from "./icons";
import { boardFromHash, shareUrl } from "@/lib/share";
import { DND_TYPE, IsoCanvas, type CanvasHandle, type CanvasStat, type Selection } from "./iso-canvas";

interface History { past: InfraGraph[]; present: InfraGraph; future: InfraGraph[] }

const initialGraph = () => graphTemplates[0].graph();

function MiniGlyph({ glyph, color = "currentColor" }: { glyph: Glyph; color?: string }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true">{glyph.mode === "fill" ? <path d={glyph.path} fill={color}/> : <path d={glyph.path} fill="none" stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"/>}</svg>;
}
const sampleNode = (kind: NodeKind): GraphNode => ({ id: kind, kind, name: kind, x: 0, y: 0, props: nodeCatalog[kind].defaults });
const Ico = ({ d }: { d: string }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d}/></svg>;

const edgeStory: Partial<Record<`${NodeKind}>${NodeKind}`, (a: GraphNode, b: GraphNode) => string>> = {
  "user>nginx": (_, b) => `Publishes ${b.name} on port ${b.props.port} and opens it in the firewall.`,
  "user>app": (_, b) => `Publishes ${b.name} on host port ${b.props.port}.`,
  "nginx>app": (a, b) => `${a.name} proxies traffic to ${b.name}:${b.props.port}; the app is only exposed internally.`,
  "app>postgres": (a, b) => `${a.name} gets a database URL for ${b.name} and waits for its healthcheck.`,
  "app>redis": (a, b) => `${a.name} gets a Redis URL for ${b.name}.`,
  "app>app": (a, b) => `${a.name} gets ${b.name.toUpperCase().replace(/-/g, "_")}_URL and starts after it.`,
  "github>actions": () => "Pushes and pull requests trigger the workflow.",
  "github>jenkins": () => "The Jenkinsfile runs for this repository's branch.",
  "actions>registry": (_, b) => `Builds every app image and pushes it to ${b.props.namespace}.`,
  "jenkins>registry": (_, b) => `Builds every app image and pushes it to ${b.props.namespace}.`,
  "actions>server": (_, b) => `Deploys over SSH to ${b.name}.`,
  "jenkins>server": (_, b) => `Deploys over SSH to ${b.name}.`,
  "registry>server": (_, b) => `${b.name} pulls released images with docker compose pull.`,
  "terraform>server": (_, b) => `Creates ${b.name} (${b.props.instanceType}) with an Elastic IP and firewall.`,
  "ansible>server": (_, b) => `Installs Docker on ${b.name} and starts the stack.`,
};

export default function Studio() {
  const [history, setHistory] = useState<History>(() => ({ past: [], present: initialGraph(), future: [] }));
  const graph = history.present;
  const [selection, setSelection] = useState<Selection>(null);
  const [fitKey, setFitKey] = useState(0);
  const [hydrated, setHydrated] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: "ok" | "warn" } | null>(null);
  /** The file the user last opened, and the selection it was opened under. */
  const [picked, setPicked] = useState({ path: "", key: "" });
  const [copied, setCopied] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<CanvasHandle>(null);
  const noticeTimer = useRef<number | undefined>(undefined);

  const flash = useCallback((text: string, tone: "ok" | "warn" = "ok") => {
    setNotice({ text, tone });
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), 2800);
  }, []);

  const commit = useCallback((next: InfraGraph | ((g: InfraGraph) => InfraGraph)) => setHistory((h) => {
    const value = typeof next === "function" ? next(h.present) : next;
    return value === h.present ? h : { past: [...h.past.slice(-60), h.present], present: value, future: [] };
  }), []);
  const replace = useCallback((next: (g: InfraGraph) => InfraGraph) => setHistory((h) => ({ ...h, present: next(h.present) })), []);
  const checkpoint = useCallback(() => setHistory((h) => ({ past: [...h.past.slice(-60), h.present], present: h.present, future: [] })), []);
  const undo = useCallback(() => setHistory((h) => h.past.length ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] } : h), []);
  const redo = useCallback(() => setHistory((h) => h.future.length ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) } : h), []);

  // Hydrate from local storage after mount so server and client markup match.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      let shared: InfraGraph | null = null;
      try { shared = boardFromHash(window.location.hash); }
      catch (error) { flash(error instanceof Error ? error.message : "This share link could not be opened.", "warn"); }
      if (shared) {
        setHistory({ past: [], present: shared, future: [] });
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
        flash(`Opened shared board “${shared.projectName}”.`);
      } else {
        try {
          const saved = localStorage.getItem(GRAPH_STORAGE_KEY);
          if (saved) setHistory({ past: [], present: parseGraph(saved), future: [] });
        } catch { /* storage unavailable or corrupt: keep the template */ }
      }
      setHydrated(true);
      setFitKey((k) => k + 1);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [flash]);
  useEffect(() => {
    if (!hydrated) return;
    try { localStorage.setItem(GRAPH_STORAGE_KEY, JSON.stringify(graph)); } catch { /* ignore */ }
  }, [graph, hydrated]);

  const files = useMemo(() => generateGraphFiles(graph), [graph]);
  const warnings = useMemo(() => lintGraph(graph), [graph]);
  const model = useMemo(() => buildModel(graph), [graph]);
  const tracer = useMemo(() => createTracer(graph, files), [graph, files]);
  const traceFor = useCallback((sel: Selection): FileTrace[] => {
    if (!sel) return [];
    if (sel.type === "node") return tracer.node(sel.id);
    const edge = graph.edges.find((e) => e.id === sel.id);
    return edge ? tracer.edge(edge.from, edge.to) : [];
  }, [graph.edges, tracer]);
  const trace = useMemo(() => traceFor(selection), [selection, traceFor]);
  const hitsByPath = useMemo(() => new Map(trace.map((t) => [t.path, new Set(t.lines)])), [trace]);
  // Show the file the user picked, unless the current selection generated nothing in it:
  // then jump to the first file the selection did generate.
  const selectionKey = selection ? `${selection.type}:${selection.id}` : "";
  const activePath = picked.key === selectionKey || !trace.length || hitsByPath.has(picked.path) ? picked.path : trace[0].path;
  const setActivePath = (path: string) => setPicked({ path, key: selectionKey });
  const selectedFile = files.find((file) => file.path === activePath) ?? files[0];
  const selectedHits = selectedFile ? hitsByPath.get(selectedFile.path) : undefined;
  const selectedNode = selection?.type === "node" ? graph.nodes.find((n) => n.id === selection.id) : undefined;
  const selectedEdge = selection?.type === "edge" ? graph.edges.find((e) => e.id === selection.id) : undefined;
  const codeRef = useRef<HTMLPreElement>(null);
  const filesRef = useRef<HTMLElement>(null);

  const select = setSelection;

  // Keep the first highlighted line in view inside the code pane (never scrolls the page).
  const firstHit = selectedHits ? Math.min(...selectedHits) : -1;
  useEffect(() => {
    const pre = codeRef.current;
    if (!pre) return;
    if (firstHit < 0) return;
    const line = pre.querySelector<HTMLElement>(`[data-line="${firstHit}"]`);
    if (line) pre.scrollTo({ top: Math.max(line.offsetTop - 48, 0), behavior: "smooth" });
  }, [firstHit, selectedFile?.path, selection]);

  function openFile(path: string) {
    setActivePath(path);
    filesRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function onCodeClick(e: ReactMouseEvent<HTMLPreElement>) {
    if (!selectedFile || window.getSelection()?.toString()) return;
    const line = (e.target as HTMLElement).closest<HTMLElement>("[data-line]");
    const owner = line && tracer.owners.get(selectedFile.path)?.[Number(line.dataset.line)];
    if (owner) select({ type: "node", id: owner });
  }
  const traceLabel = selectedNode?.name ?? (selectedEdge ? `${graph.nodes.find((n) => n.id === selectedEdge.from)?.name} → ${graph.nodes.find((n) => n.id === selectedEdge.to)?.name}` : "");
  const tracedLines = trace.reduce((sum, t) => sum + t.lines.length, 0);

  const removeSelection = useCallback(() => {
    if (!selection) return;
    if (selection.type === "node") commit((g) => removeNode(g, selection.id));
    else commit((g) => ({ ...g, edges: g.edges.filter((e) => e.id !== selection.id) }));
    setSelection(null);
  }, [commit, selection]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); redo(); return; }
      if (e.key === "Escape") setSelection(null);
      if ((e.key === "Delete" || e.key === "Backspace") && selection) { e.preventDefault(); removeSelection(); }
      if (selection?.type === "node" && e.key.startsWith("Arrow")) {
        const d = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
        if (!d) return;
        e.preventDefault();
        commit((g) => {
          const n = g.nodes.find((x) => x.id === selection.id);
          if (!n) return g;
          const x = n.x + d[0], y = n.y + d[1];
          return inBounds(x, y) && !cellTaken(g, x, y, n.id) ? updateNode(g, n.id, { x, y }) : g;
        });
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [commit, redo, removeSelection, selection, undo]);

  /** Dropped nodes land where released; clicked ones find an uncrowded cell near the centre. */
  function add(kind: NodeKind, x?: number, y?: number) {
    const dropped = x !== undefined && y !== undefined;
    const result = addNode(graph, kind, x ?? GRID_SIZE / 2, y ?? GRID_SIZE / 2, !dropped);
    if (!result.ok) { flash(result.reason, "warn"); return; }
    commit(result.graph);
    setSelection({ type: "node", id: result.node.id });
  }
  function connect(from: string, to: string) {
    const result = canConnect(graph, from, to);
    if (!result.ok) { flash(result.reason, "warn"); return; }
    commit((g) => ({ ...g, edges: [...g.edges, result.edge] }));
    setSelection({ type: "edge", id: result.edge.id });
  }
  function loadTemplate(id: string) {
    const t = graphTemplates.find((x) => x.id === id);
    if (!t) return;
    commit(t.graph());
    setSelection(null); setPicked({ path: "", key: "" }); setFitKey((k) => k + 1);
    flash(`${t.name} loaded.`);
  }
  async function importJson(file?: File) {
    if (!file) return;
    try { commit(parseGraph(await file.text())); setSelection(null); setFitKey((k) => k + 1); flash("Board imported."); }
    catch (error) { flash(error instanceof Error ? error.message : "Import failed.", "warn"); }
    if (importRef.current) importRef.current.value = "";
  }
  async function copyShareLink() {
    const url = shareUrl(graph, window.location.origin + window.location.pathname);
    try { await navigator.clipboard.writeText(url); flash("Share link copied. Anyone with it opens this board; nothing is uploaded."); }
    catch { window.prompt("Copy this share link:", url); }
  }
  async function exportPng() {
    try { await canvasRef.current?.exportPng(`${graph.projectName}-board.png`); flash("Board image downloaded."); }
    catch (error) { flash(error instanceof Error ? error.message : "Export failed.", "warn"); }
  }

  async function copy() {
    if (!selectedFile) return;
    try { await navigator.clipboard.writeText(selectedFile.content); setCopied(true); window.setTimeout(() => setCopied(false), 1400); }
    catch { flash("Clipboard is not available here.", "warn"); }
  }

  const runtimeCount = graph.nodes.filter((n) => n.kind === "app" || n.kind === "nginx" || isStore(n.kind)).length;
  const pipeline = [model.actions && "Actions", model.jenkins && "Jenkins", model.gitlab && "GitLab"].filter(Boolean).join(" + ") || "—";
  const ports = model.apps.length || model.proxies.length ? publicPorts(model).filter((p) => p !== 22) : [];
  const stats: CanvasStat[] = [
    { label: "Services", value: String(runtimeCount), icon: <Ico d="M4 7l8-4 8 4-8 4-8-4Zm0 5 8 4 8-4M4 17l8 4 8-4"/> },
    { label: "Links", value: String(graph.edges.length), icon: <Ico d="M9 15 15 9M10 6l1-1a4 4 0 0 1 6 6l-1 1M14 18l-1 1a4 4 0 0 1-6-6l1-1"/> },
    { label: "Public ports", value: ports.length ? ports.join(" · ") : "—", icon: <Ico d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18"/> },
    { label: "Pipeline", value: pipeline, icon: <Ico d="M4 6h6v4H4zM14 14h6v4h-6zM7 10v4a2 2 0 0 0 2 2h5"/> },
    { label: "Files", value: String(files.length), icon: <Ico d="M6 3h8l4 4v14H6zM14 3v4h4"/> },
  ];

  return <div className="studio">
    {notice && <div role="status" className={`studio-toast ${notice.tone}`}>{notice.text}</div>}

    <div className="studio-toolbar">
      <label className="studio-project">
        <span>Project</span>
        <input value={graph.projectName} aria-label="Project name" spellCheck={false}
          onChange={(e) => replace((g) => ({ ...g, projectName: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "") }))}
          onBlur={() => commit((g) => ({ ...g, projectName: serviceName(g.projectName) }))}/>
      </label>
      <div className="studio-templates" role="group" aria-label="Templates">
        {graphTemplates.map((t) => <button key={t.id} type="button" onClick={() => loadTemplate(t.id)} title={t.description}>{t.name}</button>)}
      </div>
      <div className="studio-actions">
        <button type="button" className="ghost" onClick={undo} disabled={!history.past.length} title="Undo (Ctrl+Z)" aria-label="Undo"><Ico d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3"/></button>
        <button type="button" className="ghost" onClick={redo} disabled={!history.future.length} title="Redo (Ctrl+Shift+Z)" aria-label="Redo"><Ico d="m15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3"/></button>
        <button type="button" className="ghost" onClick={() => void copyShareLink()} disabled={!graph.nodes.length} title="Copy a link that opens this exact board">
          <Ico d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/> Share
        </button>
        <button type="button" className="ghost" onClick={() => void exportPng()} disabled={!graph.nodes.length} title="Download the board as an image">
          <Ico d="M4 5h16v14H4zM4 15l4-4 4 4 3-3 5 5M15 9h.01"/> PNG
        </button>
        <button type="button" className="ghost" onClick={() => importRef.current?.click()}>Import</button>
        <input ref={importRef} hidden type="file" accept="application/json,.json" onChange={(e) => void importJson(e.target.files?.[0])}/>
        <button type="button" className="ghost" onClick={() => downloadBlob(new Blob([JSON.stringify(graph, null, 2)], { type: "application/json" }), `${graph.projectName}.board.json`)}>Export</button>
        <button type="button" className="ghost danger" onClick={() => { commit(emptyGraph(graph.projectName)); setSelection(null); setFitKey((k) => k + 1); }}>Clear</button>
        <button type="button" className="solid" disabled={!files.length} onClick={() => void downloadZip(files, graph.projectName).catch((e: unknown) => flash(e instanceof Error ? e.message : "Download failed.", "warn"))}>
          <Ico d="M12 3v12m-4-4 4 4 4-4M4 19h16"/> Download ZIP
        </button>
      </div>
    </div>

    <div className="studio-grid">
      <aside className="studio-palette" aria-label="Components">
        <p className="studio-kicker">Components</p>
        {nodeGroups.map((group) => <div key={group} className="palette-group">
          <h3>{group}</h3>
          {catalogList.filter((s) => s.group === group).map((spec) => {
            const full = !!spec.max && graph.nodes.filter((n) => n.kind === spec.kind).length >= spec.max;
            return <button key={spec.kind} type="button" className="palette-item" draggable={!full} disabled={full}
              onDragStart={(e) => { e.dataTransfer.setData(DND_TYPE, spec.kind); e.dataTransfer.effectAllowed = "copy"; }}
              onClick={() => add(spec.kind)} title={full ? "Already on the board" : `Drag onto the board or click to add`}>
              <span className="palette-icon" style={{ background: spec.color }}><MiniGlyph glyph={nodeGlyph(sampleNode(spec.kind))} color="#fff"/></span>
              <span><strong>{spec.label}</strong><small>{spec.description}</small></span>
            </button>;
          })}
        </div>)}
      </aside>

      <section className="studio-stage" aria-label="Board">
        <IsoCanvas graph={graph} selection={selection} stats={stats} fitKey={fitKey}
          onSelect={select} onMoveStart={checkpoint}
          onMove={(id, x, y) => replace((g) => updateNode(g, id, { x, y }))}
          onConnect={connect} onDropKind={add} onNotice={(text) => flash(text, "warn")} handleRef={canvasRef}/>
      </section>

      <aside className="studio-inspector" aria-label="Inspector">
        {selectedNode ? <NodeInspector key={selectedNode.id} node={selectedNode} graph={graph}
          onChange={(patch, record) => (record ? commit : replace)((g) => updateNode(g, selectedNode.id, patch))}
          onRename={(name) => commit((g) => updateNode(g, selectedNode.id, { name: uniqueName(g, name, selectedNode.id) }))}
          onSelect={select} onRemove={removeSelection}
          code={<CodeLinks trace={trace} active={selectedFile?.path} onOpen={openFile}/>}/>
          : selectedEdge ? <EdgeInspector graph={graph} edgeId={selectedEdge.id} onRemove={removeSelection} onSelect={select}
            code={<CodeLinks trace={trace} active={selectedFile?.path} onOpen={openFile}/>}/>
          : <Overview graph={graph} warnings={warnings} onSelect={select}/>}
      </aside>
    </div>

    <section ref={filesRef} className="studio-files" aria-label="Generated files">
      <header>
        <div><p className="studio-kicker">Generated output</p><h2>{files.length ? `${files.length} files from your board` : "Add components to generate files"}</h2></div>
        <div className="file-chips">
          {[["Docker", files.some((f) => f.path.endsWith("Dockerfile"))], ["Compose", files.some((f) => f.path === "docker-compose.yml")], ["GitHub Actions", !!model.actions], ["Jenkins", !!model.jenkins], ["GitLab CI", !!model.gitlab], ["Kubernetes", !!model.cluster], ["Terraform", !!model.terraform], ["Ansible", !!model.ansible]]
            .map(([label, on]) => <span key={String(label)} data-on={on}>{label}</span>)}
        </div>
      </header>
      {selection && <div className="trace-bar" role="status">
        <span className="trace-dot"/>
        {trace.length
          ? <span>Showing <b>{tracedLines}</b> line{tracedLines === 1 ? "" : "s"} from <b>{traceLabel}</b> in {trace.length} file{trace.length === 1 ? "" : "s"}</span>
          : <span><b>{traceLabel}</b> doesn&apos;t generate any lines yet. Connect it to something.</span>}
        <button type="button" onClick={() => setSelection(null)}>Clear</button>
      </div>}
      {files.length ? <div className={`studio-code${selection ? " is-tracing" : ""}`}>
        <nav>{files.map((file) => {
          const hits = hitsByPath.get(file.path)?.size;
          return <button type="button" key={file.path} data-traced={hits ? true : undefined} aria-current={selectedFile?.path === file.path ? "page" : undefined} onClick={() => setActivePath(file.path)}>
            <span className="file-dot" data-lang={file.language}/><span className="file-name">{file.path}</span>{hits ? <b className="file-hits">{hits}</b> : null}
          </button>;
        })}</nav>
        {selectedFile && <div className="studio-code-body">
          <div className="studio-code-bar">
            <strong>{selectedFile.path}</strong>
            <div>
              <button type="button" onClick={() => void copy()}>{copied ? "Copied" : "Copy"}</button>
              <button type="button" onClick={() => downloadFile(selectedFile)}>Download</button>
            </div>
          </div>
          <pre ref={codeRef} onClick={onCodeClick} title="Click a line to select the tile that generated it"><code>{selectedFile.content.split("\n").map((line, i) => {
            const owner = tracer.owners.get(selectedFile.path)?.[i];
            return <span key={i} data-line={i} className={`code-line${selectedHits?.has(i) ? " is-hit" : ""}${owner ? " has-owner" : ""}`}><i>{i + 1}</i>{line || " "}</span>;
          })}</code></pre>
        </div>}
      </div> : <div className="studio-files-empty">Drop an <b>App service</b> onto the board to generate a Dockerfile and Compose file.</div>}
    </section>
  </div>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="insp-field"><span>{label}</span>{children}</label>;
}

function CodeLinks({ trace, active, onOpen }: { trace: FileTrace[]; active?: string; onOpen: (path: string) => void }) {
  return <div className="insp-section">
    <h3>Generated code <small>{trace.reduce((n, t) => n + t.lines.length, 0)} lines</small></h3>
    {trace.length ? <ul className="insp-code">{trace.map((t) => <li key={t.path}>
      <button type="button" aria-current={t.path === active ? "true" : undefined} onClick={() => onOpen(t.path)}>
        <span className="insp-code-path">{t.path}</span><small>{t.lines.length === 1 ? `line ${t.lines[0] + 1}` : `${t.lines.length} lines`}</small>
      </button>
    </li>)}</ul> : <p className="insp-muted">Nothing generated yet. Connect this to another component.</p>}
  </div>;
}

function NodeInspector({ node, graph, onChange, onRename, onSelect, onRemove, code }: {
  node: GraphNode; graph: InfraGraph; code: ReactNode;
  onChange: (patch: Partial<GraphNode>, record: boolean) => void;
  onRename: (name: string) => void;
  onSelect: (s: Selection) => void;
  onRemove: () => void;
}) {
  const spec = nodeCatalog[node.kind];
  const [name, setName] = useState(node.name);
  const links = graph.edges.filter((e) => e.from === node.id || e.to === node.id);
  const visible = spec.fields.filter((field) => !field.when || ([] as string[]).concat(field.when.value).includes(node.props[field.when.key]));
  const targets = connectionRules[node.kind].map((k) => nodeCatalog[k].label);
  return <div className="insp">
    <div className="insp-head">
      <span className="palette-icon" style={{ background: spec.color }}><MiniGlyph glyph={nodeGlyph(node)} color="#fff"/></span>
      <div><p className="studio-kicker">{spec.group}</p><h2>{spec.label}</h2></div>
    </div>
    <p className="insp-desc">{spec.description}</p>
    <Field label="Name">
      <input value={name} spellCheck={false} onChange={(e) => setName(e.target.value.toLowerCase())} onBlur={() => { onRename(name); setName(serviceName(name)); }}
        onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}/>
    </Field>
    {visible.map((field) => <Field key={`${field.key}-${field.label}`} label={field.label}>
      {field.type === "select"
        ? <select value={node.props[field.key] ?? ""} onChange={(e) => {
          const props = { ...node.props, [field.key]: e.target.value };
          if (node.kind === "app" && field.key === "framework") props.port = e.target.value === "nextjs" ? "3000" : "8080";
          if (node.kind === "server" && field.key === "provider" && e.target.value in providerDefaults) Object.assign(props, providerDefaults[e.target.value as CloudProvider]);
          onChange({ props }, true);
        }}>{field.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
        : <input type={field.type === "number" ? "number" : "text"} min={field.type === "number" ? 1 : undefined} max={field.type === "number" ? 65535 : undefined}
          value={node.props[field.key] ?? ""} spellCheck={false}
          onFocus={() => onChange({}, true)}
          onChange={(e) => onChange({ props: { ...node.props, [field.key]: e.target.value } }, false)}/>}
    </Field>)}
    <div className="insp-section">
      <h3>Connections <small>{links.length}</small></h3>
      {links.length ? <ul className="insp-links">{links.map((e) => {
        const other = graph.nodes.find((n) => n.id === (e.from === node.id ? e.to : e.from));
        if (!other) return null;
        return <li key={e.id}><button type="button" onClick={() => onSelect({ type: "edge", id: e.id })}>
          <span className={`flow-dot flow-${edgeFlow(e.from === node.id ? node.kind : other.kind, e.from === node.id ? other.kind : node.kind)}`}/>
          {e.from === node.id ? "→" : "←"} {other.name}<small>{nodeCatalog[other.kind].label}</small>
        </button></li>;
      })}</ul> : <p className="insp-muted">Drag the <b>+</b> handle on the tile to another component.</p>}
      {targets.length > 0 && <p className="insp-muted">Can connect to: {targets.join(", ")}.</p>}
    </div>
    {code}
    <button type="button" className="insp-remove" onClick={onRemove}>Remove {node.name}</button>
  </div>;
}

function EdgeInspector({ graph, edgeId, onRemove, onSelect, code }: { graph: InfraGraph; edgeId: string; onRemove: () => void; onSelect: (s: Selection) => void; code: ReactNode }) {
  const edge = graph.edges.find((e) => e.id === edgeId)!;
  const a = graph.nodes.find((n) => n.id === edge.from), b = graph.nodes.find((n) => n.id === edge.to);
  if (!a || !b) return null;
  const flow = edgeFlow(a.kind, b.kind);
  const story = edgeStory[`${a.kind}>${b.kind}`]?.(a, b);
  return <div className="insp">
    <div className="insp-head"><span className={`flow-badge flow-${flow}`}/><div><p className="studio-kicker">Connection · {flow}</p><h2>{a.name} → {b.name}</h2></div></div>
    {story && <p className="insp-desc">{story}</p>}
    <div className="insp-pair">
      <button type="button" onClick={() => onSelect({ type: "node", id: a.id })}>{nodeCatalog[a.kind].label}<b>{a.name}</b></button>
      <span>→</span>
      <button type="button" onClick={() => onSelect({ type: "node", id: b.id })}>{nodeCatalog[b.kind].label}<b>{b.name}</b></button>
    </div>
    {code}
    <button type="button" className="insp-remove" onClick={onRemove}>Remove connection</button>
  </div>;
}

function Overview({ graph, warnings, onSelect }: { graph: InfraGraph; warnings: ReturnType<typeof lintGraph>; onSelect: (s: Selection) => void }) {
  return <div className="insp">
    <div className="insp-head"><span className="palette-icon" style={{ background: "#176b4d" }}><MiniGlyph glyph={{ mode: "stroke", path: "m12 2.8 8 4.6v9.2l-8 4.6-8-4.6V7.4l8-4.6Zm0 9.2 8-4.6M12 12v9.2M12 12 4 7.4" }} color="#fff"/></span>
      <div><p className="studio-kicker">Board</p><h2>{graph.projectName}</h2></div></div>
    <p className="insp-desc">Select a component or connection to edit it. Every change regenerates the files below instantly, in your browser.</p>
    <div className="insp-section">
      <h3>Checks <small>{warnings.length || "✓"}</small></h3>
      {warnings.length ? <ul className="insp-checks">{warnings.map((w, i) => <li key={i} data-level={w.level}>
        {w.nodeId ? <button type="button" onClick={() => onSelect({ type: "node", id: w.nodeId! })}>{w.text}</button> : <span>{w.text}</span>}
      </li>)}</ul> : <p className="insp-muted">Everything is wired up.</p>}
    </div>
    <div className="insp-section">
      <h3>How it works</h3>
      <ol className="insp-steps">
        <li>Drag components from the left onto a tile.</li>
        <li>Drag a tile&apos;s <b>+</b> handle onto another to connect them.</li>
        <li>Click a tile or connection to highlight the code it generates; click a code line to find its tile.</li>
        <li>Move tiles by dragging; pan the board by dragging empty space.</li>
        <li>Download the ZIP when the files look right.</li>
      </ol>
    </div>
  </div>;
}
