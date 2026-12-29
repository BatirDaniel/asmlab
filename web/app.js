// AsmLab: the IDE front end (editor, Solution Explorer, build, live checking, console, debugger, options).
"use strict";
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const base = (p) => String(p).split(/[\\/]/).pop();
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), typeof ms === "function" ? ms() : ms); }; };
async function api(path, body) {
  const r = await fetch(path, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return r.json();
}

// ------------------------------------------------------------------ settings (Tools > Options)
const FONTS = ["Cascadia Mono", "Cascadia Code", "JetBrains Mono", "Fira Code", "Menlo", "Monaco", "SF Mono", "Consolas", "Courier New", "Andale Mono"];
const LIGATURE_FONTS = ["Cascadia Code", "JetBrains Mono", "Fira Code"];
const DEFAULTS = {
  theme: "dark", restoreTabs: true, debugWindowsAlways: false,
  fontFamily: "Cascadia Mono", fontSize: 14, lineHeight: 0, fontWeight: "normal", ligatures: false, consoleFontSize: 13, uiFontSize: 12,
  wordWrap: "off", lineNumbers: "on", minimap: false, renderWhitespace: "none", highlightLine: "all", bracketPairs: true, guides: true,
  smoothScrolling: true, cursorStyle: "line", cursorBlinking: "blink", stickyScroll: true, folding: true, mouseWheelZoom: true, codeLens: false,
  tabSize: 8, insertSpaces: false,
  fmt: { opCol: 8, argCol: 16, commentCol: 40, keywordCase: "lower", alignData: true, useTabs: false, commaSpace: true },
  formatOnSave: false, formatOnPaste: false, formatOnType: false,
  liveCheck: true, liveDelay: 700, analysis: true, showSuggestions: true,
  rules: Object.fromEntries(Object.keys(RULES).map((k) => [k, true])),
  hoverDocs: true, hoverNumbers: true, quickSuggestions: true, paramHints: true, snippetsFirst: false,
  saveBeforeBuild: true, showErrorsOnFail: true, autoSave: "off", autoSaveDelay: 1500, defaultPlatform: "auto",
  hexDisplay: true, highlightChanged: true, openRegistersOnBreak: true, stepFirstLine: true,
};
const SET = (() => {
  const s = JSON.parse(localStorage.getItem("asmlab.settings") || "{}");
  const m = Object.assign(structuredClone(DEFAULTS), s);
  m.fmt = Object.assign({}, DEFAULTS.fmt, s.fmt || {});
  m.rules = Object.assign({}, DEFAULTS.rules, s.rules || {});
  return m;
})();
const saveSettings = () => localStorage.setItem("asmlab.settings", JSON.stringify(SET));

const S = {
  folders: [], kinds: {}, tabs: [], active: null, bps: {}, expanded: new Set(), selected: null,
  mode: "idle", debugPath: null, lastDbg: null, prevDbg: null, decos: [], out: { Build: "", Debug: "" },
  diag: {}, errSel: null, errSort: { key: null, dir: 1 }, filters: { error: true, warning: true, info: true }, checkSeq: 0, tempBp: null,
};
let editor, monaco;

// ------------------------------------------------------------------ startup
document.documentElement.dataset.theme = SET.theme === "hc" ? "dark" : SET.theme;
require.config({ paths: { vs: "/monaco/vs" } });
require(["vs/editor/editor.main"], async (m) => {
  monaco = m;
  registerMasm(monaco, { debugValue, opts: () => SET, formatOptions: () => Object.assign({ tabSize: SET.tabSize }, SET.fmt) });
  await document.fonts.load(`14px "${SET.fontFamily}"`).catch(() => {});
  editor = monaco.editor.create($("#editor"), Object.assign({ language: "masm", automaticLayout: true, glyphMargin: true,
    scrollBeyondLastLine: false, lineNumbersMinChars: 4, fixedOverflowWidgets: true, "semanticHighlighting.enabled": false,
    lightbulb: { enabled: "on" } }, editorOptions()));
  applySettings(false);
  editorActions();
  editor.onDidChangeCursorPosition((e) => { updateStatusPos(); syncNavbar(e.position.lineNumber); });
  editor.onDidChangeCursorSelection(updateStatusPos);
  editor.onMouseDown((e) => {
    const T = monaco.editor.MouseTargetType;
    if (e.target.type === T.GUTTER_GLYPH_MARGIN) toggleBp(e.target.position.lineNumber);
  });
  editor.onDidPaste((e) => { if (SET.formatOnPaste) editor.getAction("editor.action.formatSelection")?.run(); });
  wireUi();
  buildReference();
  renderRecent();
  await refreshTree();
  const st = await api("/api/state");
  if (st.missing && st.missing.length) log("Build", "Warning: missing tools: " + st.missing.join(", ") + "\n");
  S.bps = migrateBps(JSON.parse(localStorage.getItem("asmlab.bps") || "{}"));
  if (SET.restoreTabs) {
    for (const p of JSON.parse(localStorage.getItem("asmlab.open") || "[]")) await openFile(p, true);
    const act = localStorage.getItem("asmlab.active");
    if (act && S.tabs.find((t) => t.path === act)) activate(act);
  }
  $("#platform").value = SET.defaultPlatform;
  showPanel(localStorage.getItem("asmlab.panel") || "errors");
  setMode("idle"); renderBps(); renderTabs();
});

function editorOptions() {
  return {
    theme: { dark: "asmlab-dark", light: "asmlab-light", blue: "asmlab-blue", hc: "asmlab-hc" }[SET.theme] || "asmlab-dark",
    fontFamily: `"${SET.fontFamily}", Menlo, monospace`, fontSize: +SET.fontSize, lineHeight: +SET.lineHeight || 0, fontWeight: SET.fontWeight,
    fontLigatures: SET.ligatures && LIGATURE_FONTS.includes(SET.fontFamily),
    wordWrap: SET.wordWrap, lineNumbers: SET.lineNumbers, minimap: { enabled: SET.minimap, renderCharacters: false }, renderWhitespace: SET.renderWhitespace,
    renderLineHighlight: SET.highlightLine, bracketPairColorization: { enabled: SET.bracketPairs }, guides: { indentation: SET.guides },
    smoothScrolling: SET.smoothScrolling, cursorStyle: SET.cursorStyle, cursorBlinking: SET.cursorBlinking, stickyScroll: { enabled: SET.stickyScroll },
    folding: SET.folding, mouseWheelZoom: SET.mouseWheelZoom, tabSize: +SET.tabSize, insertSpaces: SET.insertSpaces, detectIndentation: false,
    hover: { enabled: true, delay: 350 }, quickSuggestions: SET.quickSuggestions, parameterHints: { enabled: SET.paramHints },
    snippetSuggestions: SET.snippetsFirst ? "top" : "inline", formatOnType: SET.formatOnType,
  };
}
function applySettings(save = true) {
  if (save) saveSettings();
  const th = SET.theme === "hc" ? "dark" : SET.theme;
  document.documentElement.dataset.theme = th;
  document.documentElement.style.setProperty("--code-font", `"${SET.fontFamily}", Menlo, monospace`);
  document.body.style.fontSize = SET.uiFontSize + "px";
  $("#console").style.fontSize = SET.consoleFontSize + "px";
  $("#hexMode").checked = SET.hexDisplay;
  document.body.classList.toggle("showdbg", SET.debugWindowsAlways);
  if (!editor) return;
  document.fonts.load(`14px "${SET.fontFamily}"`).then(() => { editor.updateOptions(editorOptions()); monaco.editor.remeasureFonts(); });
  editor.updateOptions(editorOptions());
  monaco.editor.setTheme(editorOptions().theme);
  for (const t of S.tabs) t.model.updateOptions({ tabSize: +SET.tabSize, insertSpaces: SET.insertSpaces });
  $("#stIndent").textContent = SET.insertSpaces ? "SPC" : "TAB";
  S.tabs.forEach((t) => scheduleCheck(t, true));
}

// editor context menu and key bindings
function editorActions() {
  const K = monaco.KeyMod, C = monaco.KeyCode;
  const add = (id, label, keys, fn, group, order) => editor.addAction({ id, label, keybindings: keys, contextMenuGroupId: group, contextMenuOrder: order, run: fn });
  add("asmlab.bp", "Breakpoint: Toggle", [C.F9], () => cmd.toggleBp(), "9_debug", 1);
  add("asmlab.runToCursor", "Run To Cursor", [K.CtrlCmd | C.F10], () => cmd.runToCursor(), "9_debug", 2);
  add("asmlab.formatDoc", "Format Document", [K.chord(K.CtrlCmd | C.KeyK, K.CtrlCmd | C.KeyD)], () => cmd.formatDoc(), "1_modification", 1);
  add("asmlab.upper", "Make Uppercase", [K.CtrlCmd | K.Shift | C.KeyU], () => cmd.upper(), null);
  add("asmlab.lower", "Make Lowercase", [K.CtrlCmd | C.KeyU], () => cmd.lower(), null);
  add("asmlab.convert", "Convert Number...", [], () => cmd.converter(true), "1_modification", 3);
  add("asmlab.explain", "Explain Instruction", [K.CtrlCmd | K.Shift | C.Slash], () => cmd.explain(), "navigation", 9);
}

// ------------------------------------------------------------------ Solution Explorer
async function refreshTree() {
  const st = await api("/api/state");
  S.folders = st.folders; S.kinds = st.kinds;
  if (!S.expanded.size) {
    const saved = JSON.parse(localStorage.getItem("asmlab.expanded") || "null");
    if (saved) saved.forEach((p) => S.expanded.add(p));
    else S.folders.forEach((f) => { S.expanded.add(f.path); (f.children || []).forEach((c) => c.dir && S.expanded.add(c.path)); });
  }
  renderTree();
}
function renderTree() {
  const box = $("#tree"), sc = box.scrollTop, q = $("#treeFilter").value.trim().toLowerCase();
  box.innerHTML = "";
  const matches = (n) => !q || (n.dir ? (n.children || []).some(matches) : n.name.toLowerCase().includes(q));
  const add = (n, depth, root) => {
    if (!matches(n)) return;
    const d = document.createElement("div");
    d.className = "node" + (S.selected === n.path ? " sel" : "");
    d.style.paddingLeft = depth * 14 + 2 + "px";
    const ext = n.dir ? "" : n.name.split(".").pop().toLowerCase();
    const open = q ? true : S.expanded.has(n.path);
    const errs = !n.dir && S.diag[n.path] ? allDiag(n.path).filter((x) => x.sev === "error").length : 0;
    d.innerHTML = `<span class="tw">${n.dir ? (open ? "◢" : "▷") : ""}</span><span class="fi ${root ? "root" : n.dir ? "folder" : ext === "asm" ? "asm" : ext === "inc" ? "inc" : "txt"}"></span>` +
      `<span>${esc(root ? `Solution '${n.name}'` : n.name)}</span>${root ? `<span class="meta">(${countFiles(n)} files)</span>` : ""}${errs ? `<span class="badge">${errs} ✕</span>` : ""}`;
    d.title = n.path;
    d.onclick = () => { S.selected = n.path; if (n.dir) { open ? S.expanded.delete(n.path) : S.expanded.add(n.path); saveExpanded(); } renderTree(); };
    d.ondblclick = () => { if (!n.dir) openFile(n.path); };
    d.oncontextmenu = (e) => { e.preventDefault(); S.selected = n.path; renderTree(); treeMenu(e, n, root); };
    box.appendChild(d);
    if (n.dir && open) (n.children || []).forEach((c) => add(c, depth + 1, false));
  };
  S.folders.forEach((f) => add(f, 0, true));
  box.scrollTop = sc;
}
const countFiles = (n) => (n.children || []).reduce((a, c) => a + (c.dir ? countFiles(c) : 1), 0);
const saveExpanded = () => localStorage.setItem("asmlab.expanded", JSON.stringify([...S.expanded]));
function treeMenu(e, n, root) {
  const items = [];
  if (!n.dir) items.push(["Open", () => openFile(n.path)], ["-"],
    ["Build", () => openFile(n.path).then(() => cmd.build())], ["Start Without Debugging", () => openFile(n.path).then(() => cmd.runNoDebug())],
    ["Start Debugging", () => openFile(n.path).then(() => cmd.debugContinue())], ["Check Syntax", () => openFile(n.path).then(() => cmd.checkNow())], ["Clean", () => api("/api/clean", { path: n.path }).then(() => status("Clean succeeded"))]);
  if (n.dir) items.push(["Add New File...", () => cmd.newFile(n.path)]);
  items.push(["-"], ["Copy Full Path", () => navigator.clipboard && navigator.clipboard.writeText(n.path)]);
  if (window.pywebview) items.push(["Reveal in Finder", () => window.pywebview.api.reveal(n.path)]);
  if (root) items.push(["-"], ["Remove Folder from Solution Explorer", async () => { await api("/api/folder", { folder: n.path, remove: true }); refreshTree(); }]);
  popup(e.clientX, e.clientY, items);
}
function allFiles() { const a = []; const w = (n) => (n.dir ? (n.children || []).forEach(w) : a.push(n.path)); S.folders.forEach(w); return a; }

// ------------------------------------------------------------------ documents (tabs)
async function openFile(path, quiet) {
  let t = S.tabs.find((x) => x.path === path);
  if (!t) {
    const r = await api("/api/file?path=" + encodeURIComponent(path));
    if (r.error) { if (!quiet) dialogMsg("AsmLab", `Cannot open ${path}:\n${r.error}`); return; }
    const lang = /\.(asm|inc|mac)$/i.test(path) ? "masm" : "plaintext";
    const model = monaco.editor.createModel(r.content, lang, monaco.Uri.file(path));
    model.updateOptions({ tabSize: +SET.tabSize, insertSpaces: SET.insertSpaces });
    t = { path, model, name: base(path), dirty: false, ro: false, saved: model.getAlternativeVersionId() };
    model.onDidChangeContent(() => {
      t.dirty = t.saved !== model.getAlternativeVersionId(); renderTabs();
      if (SET.liveCheck && S.diag[path] && S.diag[path].Build && S.diag[path].Build.length) setDiag(path, "Build", []);
      scheduleCheck(t); refreshOutline();
      if (SET.autoSave === "delay") autoSave(t);
    });
    S.tabs.push(t);
    scheduleCheck(t, true);
  }
  activate(path); persistTabs(); addRecent(path);
  return t;
}
const autoSave = debounce((t) => { if (t.dirty && S.tabs.includes(t)) save(t, true); }, () => +SET.autoSaveDelay);
function openVirtual(name, content, lang) {
  const path = "virtual:" + name;
  let t = S.tabs.find((x) => x.path === path);
  if (t) t.model.setValue(content);
  else { t = { path, model: monaco.editor.createModel(content, lang || "plaintext"), name, dirty: false, ro: true }; S.tabs.push(t); }
  activate(path);
}
function activate(path) {
  const cur = activeTab();
  if (cur) cur.view = editor.saveViewState();
  const t = S.tabs.find((x) => x.path === path);
  if (!t) return;
  S.active = path;
  editor.setModel(t.model);
  editor.updateOptions({ readOnly: !!t.ro || S.mode === "debugging" });
  if (t.view) editor.restoreViewState(t.view);
  editor.focus();
  $("#welcome").classList.add("hidden");
  renderTabs(); updateDecos(); updateKind(); refreshOutline(); updateStatusPos(); renderErrors();
  localStorage.setItem("asmlab.active", path);
  $("#wintitle").textContent = t.name + " - AsmLab";
  document.title = t.name + " - AsmLab";
}
function renderTabs() {
  const box = $("#tabs"); box.innerHTML = "";
  for (const t of S.tabs) {
    const d = document.createElement("div");
    d.className = "tab" + (t.path === S.active ? " active" : "") + (t.ro ? " ro" : "") + (t.dirty ? " dirty" : "");
    d.innerHTML = `<span>${esc(t.name)}${t.dirty ? " *" : ""}</span><span class="x" title="Close (Ctrl+W)">${t.dirty ? "●" : "×"}</span>`;
    d.onmousedown = (e) => { if (e.button === 1) { e.preventDefault(); closeTab(t.path); } };
    d.onclick = (e) => (e.target.classList.contains("x") ? closeTab(t.path) : activate(t.path));
    d.oncontextmenu = (e) => { e.preventDefault(); popup(e.clientX, e.clientY, [["Save", () => save(t)], ["Close", () => closeTab(t.path)],
      ["Close All But This", () => cmd.closeOthers(t.path)], ["Close All Documents", () => cmd.closeAll()], ["-"],
      ["Copy Full Path", () => navigator.clipboard && navigator.clipboard.writeText(t.path)], ...(window.pywebview && !t.ro ? [["Open Containing Folder", () => window.pywebview.api.reveal(t.path)]] : [])]); };
    d.title = t.path;
    box.appendChild(d);
  }
  if (!S.tabs.length) { $("#welcome").classList.remove("hidden"); $("#wintitle").textContent = "AsmLab"; renderRecent(); }
}
async function closeTab(path) {
  const t = S.tabs.find((x) => x.path === path);
  if (!t) return;
  if (t.dirty) {
    const a = await choiceDlg("AsmLab", `Save changes to ${t.name}?`, ["Save", "Don't Save", "Cancel"]);
    if (a === "Cancel" || a === null) return;
    if (a === "Save" && !(await save(t))) return;
  }
  const i = S.tabs.indexOf(t);
  S.tabs.splice(i, 1); t.model.dispose();
  delete S.diag[path];
  if (S.active === path) { const n = S.tabs[Math.max(0, i - 1)]; S.active = null; if (n) activate(n.path); else { editor.setModel(null); refreshOutline(); } }
  renderTabs(); persistTabs(); renderErrors();
}
function persistTabs() { localStorage.setItem("asmlab.open", JSON.stringify(S.tabs.filter((t) => !t.ro).map((t) => t.path))); }
const activeTab = () => S.tabs.find((x) => x.path === S.active);
async function save(t, quiet) {
  t = t || activeTab();
  if (!t || t.ro) return true;
  if (SET.formatOnSave && t.model.getLanguageId() === "masm") {
    const f = formatMasm(t.model.getValue(), Object.assign({ tabSize: SET.tabSize }, SET.fmt));
    if (f !== t.model.getValue()) t.model.pushEditOperations([], [{ range: t.model.getFullModelRange(), text: f }], () => null);
  }
  const r = await api("/api/file", { path: t.path, content: t.model.getValue() });
  if (r.error) { dialogMsg("Save", r.error); return false; }
  t.saved = t.model.getAlternativeVersionId(); t.dirty = false; renderTabs();
  if (!quiet) status("Item(s) Saved");
  return true;
}
async function saveAll() { for (const t of S.tabs) if (t.dirty) await save(t, true); status("Item(s) Saved"); }
function addRecent(p) {
  const r = JSON.parse(localStorage.getItem("asmlab.recent") || "[]").filter((x) => x !== p);
  r.unshift(p); localStorage.setItem("asmlab.recent", JSON.stringify(r.slice(0, 12)));
}
function renderRecent() {
  const r = JSON.parse(localStorage.getItem("asmlab.recent") || "[]");
  $("#recentList").innerHTML = r.length ? "" : `<div class="empty" style="padding:0">Files you open will appear here.</div>`;
  r.slice(0, 8).forEach((p) => {
    const d = document.createElement("div"); d.className = "rec";
    d.innerHTML = `<b>${esc(base(p))}</b><span>${esc(p.replace(/[\\/][^\\/]+$/, ""))}</span>`;
    d.onclick = () => openFile(p); $("#recentList").appendChild(d);
  });
}

function updateKind() {
  const t = activeTab();
  const sc = $("#navScope");
  if (!t || t.ro) { $("#stKind").textContent = ""; sc.innerHTML = ""; return; }
  const k = $("#platform").value === "auto" ? detectKind(t.model.getValue()) : $("#platform").value;
  $("#stKind").textContent = S.kinds[k] || k;
  sc.innerHTML = `<option>${esc(t.name.replace(/\.\w+$/, ""))} (${esc(S.kinds[k] || k)})</option>`;
}
function detectKind(text) {
  const m = text.match(/;\s*asmlab\s*:\s*(x64|x86|dos)/i);
  if (m) return m[1].toLowerCase();
  const t = text.replace(/;[^\n]*/g, "").toLowerCase();
  if (t.includes("irvine16") || /\.model\s+(small|tiny|medium|compact|large)/.test(t) || /\bint\s+21h/.test(t)) return "dos";
  if (t.includes("irvine64")) return "x64";
  if (t.includes("irvine32") || /\.(386|486|586|686)/.test(t) || /\.model\s+flat/.test(t)) return "x86";
  if (/\b(rax|rbx|rcx|rdx|rsi|rdi|rsp|rbp|r8|r9|r1[0-5])\b/.test(t)) return "x64";
  return "x86";
}
function updateStatusPos() {
  if (!editor || !editor.getModel()) return;
  const p = editor.getPosition(), sel = editor.getSelection();
  $("#stPos").textContent = `Ln ${p.lineNumber}, Col ${p.column}`;
  const n = editor.getModel().getValueInRange(sel).length;
  $("#stSel").textContent = n ? `Sel ${n}` : "";
}

// ------------------------------------------------------------------ navigation bar and Outline
function symbolsFlat() {
  const m = editor && editor.getModel();
  if (!m || m.getLanguageId() !== "masm") return [];
  const out = [];
  const walk = (arr, depth) => arr.forEach((s) => { out.push({ name: s.name, detail: s.detail, kind: s.kind, line: s.range.startLineNumber, end: s.range.endLineNumber, depth }); walk(s.children || [], depth + 1); });
  walk(documentSymbols(m, monaco), 0);
  return out;
}
const symClass = (d) => ({ PROC: "proc", label: "label", EQU: "const", MACRO: "macro" }[d] || "data");
const symLetter = (d) => ({ PROC: "P", label: "L", EQU: "C", MACRO: "M" }[d] || "V");
const refreshOutline = debounce(() => {
  const syms = symbolsFlat();
  const nav = $("#navProc");
  nav.innerHTML = `<option value="0">(Go to procedure, label or variable)</option>` + syms.map((s) => `<option value="${s.line}">${"  ".repeat(s.depth)}${esc(s.name)}  ${s.detail === "PROC" ? "PROC" : s.detail === "label" ? ":" : s.detail}</option>`).join("");
  S.navSyms = syms;
  if (editor && editor.getModel()) syncNavbar(editor.getPosition().lineNumber);
  const box = $("#outline");
  box.innerHTML = syms.length ? "" : `<div class="empty">No procedures, labels or variables in this document.</div>`;
  syms.forEach((s) => {
    const d = document.createElement("div"); d.className = "node";
    d.style.paddingLeft = 8 + s.depth * 16 + "px";
    d.innerHTML = `<span class="sym ${symClass(s.detail)}">${symLetter(s.detail)}</span><span>${esc(s.name)}</span><span class="meta">${s.detail === "label" ? "" : esc(s.detail)} · ${s.line}</span>`;
    d.onclick = () => goLine(s.line);
    box.appendChild(d);
  });
}, 300);
function syncNavbar(line) {
  const syms = S.navSyms || [];
  let best = null;
  for (const s of syms) if (s.detail === "PROC" ? s.line <= line && line <= s.end : s.line <= line && (s.detail === "label") && (!best || s.line >= best.line)) best = s;
  const proc = syms.find((s) => s.detail === "PROC" && s.line <= line && line <= s.end);
  const lab = syms.filter((s) => s.detail === "label" && s.line <= line && (!proc || s.line >= proc.line)).pop();
  $("#navProc").value = String((lab || proc || { line: 0 }).line);
}
function goLine(line, col) {
  editor.revealLineInCenter(line);
  editor.setPosition({ lineNumber: line, column: col || 1 });
  editor.focus();
  const d = editor.deltaDecorations([], [{ range: new monaco.Range(line, 1, line, 1), options: { isWholeLine: true, className: "flash-line" } }]);
  setTimeout(() => editor.deltaDecorations(d, []), 700);
}

// ------------------------------------------------------------------ live checking and Error List
// MASM's own message stays (it is the real assembler), enriched with AsmLab's explanation for the same line
function mergedDiag(path) {
  const d = S.diag[path] || {};
  const anaAll = d["Code Analysis"] || [];
  const enrich = (m) => {
    if (m.sev !== "error" || !m.line) return m;
    const a = anaAll.find((x) => x.sev === "error" && x.line === m.line);
    if (a && m.code === "A2006" && a.code === "AL011") return Object.assign({}, m, { col: a.col, endCol: a.endCol, hint: a.code });
    return a ? Object.assign({}, m, { msg: `${m.msg}: ${a.msg}`, col: a.col, endCol: a.endCol, hint: a.code }) : m;
  };
  const live = (d["Live Check"] || []).map(enrich), build = (d.Build || []).map(enrich);
  const errLines = new Set([...live, ...build].filter((x) => x.sev === "error").map((x) => x.line));
  const ana = anaAll.filter((x) => !(x.sev === "error" && errLines.has(x.line)));
  return { Build: build, "Live Check": live, "Code Analysis": ana };
}
function allDiag(path) {
  const m = mergedDiag(path);
  return [...m.Build, ...m["Live Check"], ...m["Code Analysis"]].map((x) => Object.assign({ path, file: base(path) }, x));
}
function scheduleCheck(t, now) {
  if (!t || t.ro || t.model.getLanguageId() !== "masm") return;
  clearTimeout(t._ana); clearTimeout(t._live);
  t._ana = setTimeout(() => runAnalysis(t), now ? 0 : 250);
  if (SET.liveCheck && /\.asm$/i.test(t.path)) t._live = setTimeout(() => runLive(t), now ? 50 : +SET.liveDelay);
  else setDiag(t.path, "Live Check", []);
}
function runAnalysis(t) {
  if (!S.tabs.includes(t)) return;
  let res = SET.analysis ? analyze(t.model.getValue(), { rules: SET.rules }) : [];
  if (!SET.showSuggestions) res = res.filter((x) => x.sev !== "info");
  setDiag(t.path, "Code Analysis", res);
}
async function runLive(t) {
  if (!S.tabs.includes(t)) return;
  const seq = ++S.checkSeq, ver = t.model.getVersionId();
  $("#stCheck").textContent = "Checking...";
  const plat = $("#platform").value;
  let r;
  try { r = await api("/api/check", { path: t.path, content: t.model.getValue(), kind: plat === "auto" ? null : plat }); } catch (e) { r = { messages: [] }; }
  if (!S.tabs.includes(t) || t.model.getVersionId() !== ver) return;
  setDiag(t.path, "Live Check", (r.messages || []).map((m) => Object.assign({}, m, { source: "Live Check" })));
  if (seq === S.checkSeq) updateCheckStatus();
}
function updateCheckStatus() {
  const t = activeTab();
  if (!t || t.ro) { $("#stCheck").textContent = ""; return; }
  const d = allDiag(t.path), e = d.filter((x) => x.sev === "error").length, w = d.filter((x) => x.sev === "warning").length;
  $("#stCheck").textContent = !e && !w ? "✓ No issues found" : "";
}
function setDiag(path, source, list) {
  S.diag[path] = S.diag[path] || {};
  S.diag[path][source] = list.map((m) => Object.assign({ source }, m));
  const t = S.tabs.find((x) => x.path === path);
  if (t) {
    const merged = mergedDiag(path);
    const sevMap = { error: monaco.MarkerSeverity.Error, warning: monaco.MarkerSeverity.Warning, info: monaco.MarkerSeverity.Info };
    const lines = t.model.getLineCount();
    for (const [src, owner] of [["Build", "build"], ["Live Check", "live"], ["Code Analysis", "analysis"]]) {
    const source = src, shown = merged[src];
    monaco.editor.setModelMarkers(t.model, owner, shown.filter((m) => m.line > 0 && m.line <= lines).map((m) => {
      const ln = t.model.getLineContent(m.line), first = ln.search(/\S/) + 1 || 1;
      const sc = m.col && m.col > 1 ? m.col : first, ec = m.endCol && m.endCol > sc ? m.endCol : t.model.getLineMaxColumn(m.line);
      return { startLineNumber: m.line, endLineNumber: m.line, startColumn: sc, endColumn: m.sev === "info" ? Math.min(ec, sc + 3) : ec,
        message: m.msg + (MASM_ERRORS[m.code] ? "\n\n" + MASM_ERRORS[m.code][1] : ""), severity: sevMap[m.sev] || sevMap.error, code: m.hint || m.code, source: source };
    }));
    }
  }
  renderErrors(); renderTreeBadgesSoon(); updateCheckStatus();
}
const renderTreeBadgesSoon = debounce(renderTree, 400);
function currentErrors() {
  const scope = $("#errScope").value;
  const paths = scope === "current" ? (S.active && !S.active.startsWith("virtual:") ? [S.active] : []) : S.tabs.filter((t) => !t.ro).map((t) => t.path);
  if (scope === "current" && S.lastBuildPath && !paths.includes(S.lastBuildPath) && !S.active) paths.push(S.lastBuildPath);
  let all = paths.flatMap((p) => allDiag(p));
  const src = $("#errSource").value;
  if (src !== "all") all = all.filter((x) => x.source === src);
  return all;
}
function renderErrors() {
  const all = currentErrors();
  const cnt = (s) => all.filter((x) => x.sev === s).length;
  const ne = cnt("error"), nw = cnt("warning"), ni = cnt("info");
  $("#fErr span").textContent = `${ne} Error${ne === 1 ? "" : "s"}`;
  $("#fWarn span").textContent = `${nw} Warning${nw === 1 ? "" : "s"}`;
  $("#fInfo span").textContent = `${ni} Message${ni === 1 ? "" : "s"}`;
  $("#stErr").textContent = ne; $("#stWarn").textContent = nw;
  const q = $("#errSearch").value.toLowerCase();
  let rows = all.filter((x) => S.filters[x.sev] && (!q || (x.code + " " + x.msg + " " + x.file).toLowerCase().includes(q)));
  const k = S.errSort.key;
  const order = { error: 0, warning: 1, info: 2 };
  rows.sort((a, b) => k ? (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * S.errSort.dir : (order[a.sev] - order[b.sev]) || (a.line - b.line));
  $$("#errTable th").forEach((th) => th.classList.toggle("sorted", th.dataset.sort === k));
  const tb = $("#errTable tbody"); tb.innerHTML = "";
  rows.forEach((m, i) => {
    const tr = document.createElement("tr");
    const id = `${m.path}|${m.line}|${m.code}|${m.msg}`;
    if (S.errSel === id) tr.className = "sel";
    tr.innerHTML = `<td><i class="sev sev-${m.sev}"></i></td><td>${esc(m.code)}</td><td class="wrap">${esc(m.msg)}</td><td>${esc(m.file)}</td><td>${m.line || ""}</td><td>${esc(m.source)}</td>`;
    tr.onclick = () => { S.errSel = id; $$("#errTable tr.sel").forEach((x) => x.classList.remove("sel")); tr.classList.add("sel"); showErrDetail(m); };
    tr.ondblclick = async () => { if (m.line) { if (S.active !== m.path) await openFile(m.path); goLine(m.line, m.col); } };
    tb.appendChild(tr);
  });
  if (!rows.length) tb.innerHTML = `<tr class="dim"><td></td><td colspan="5">${all.length ? "No items match the current filter." : "No issues found."}</td></tr>`;
}
function showErrDetail(m) {
  const info = MASM_ERRORS[m.code];
  const t = S.tabs.find((x) => x.path === m.path);
  const src = t && m.line ? t.model.getLineContent(m.line) : "";
  $("#errDetail").className = "";
  $("#errDetail").innerHTML = `<h4><i class="sev sev-${m.sev}"></i> ${esc(m.code || "")} ${info ? esc(info[0]) : ""}</h4><div>${esc(m.msg)}</div>` +
    (info ? `<div style="margin-top:6px"><b>How to fix:</b> ${esc(info[1])}</div>` : "") +
    (src ? `<div class="src">${esc(m.line + ":  " + src)}</div>` : "") +
    `<div style="margin-top:6px;color:var(--dim)">Source: ${esc(m.source)}. Double-click the row to go to the line${m.source === "Code Analysis" ? "; press Ctrl+. on the line for a quick fix" : ""}.</div>`;
}

// ------------------------------------------------------------------ breakpoints and decorations
function migrateBps(b) {
  for (const k in b) b[k] = (b[k] || []).map((x) => (typeof x === "number" ? { line: x, on: true } : x));
  return b;
}
const enabledBps = (p) => (S.bps[p] || []).filter((b) => b.on).map((b) => b.line);
function persistBps() { localStorage.setItem("asmlab.bps", JSON.stringify(S.bps)); renderBps(); updateDecos(); sendBps(); }
function sendBps() { if (S.mode === "debugging") api("/api/debug/cmd", { cmd: "none", breakpoints: enabledBps(S.debugPath).concat(S.tempBp ? [S.tempBp] : []) }); }
function toggleBp(line) {
  const t = activeTab(); if (!t || t.ro) return;
  const arr = S.bps[t.path] = S.bps[t.path] || [];
  const i = arr.findIndex((b) => b.line === line);
  i >= 0 ? arr.splice(i, 1) : arr.push({ line, on: true });
  persistBps();
}
function renderBps() {
  const tb = $("#bpTable tbody"); tb.innerHTML = "";
  const list = Object.entries(S.bps).flatMap(([p, arr]) => arr.map((b) => ({ p, b }))).sort((a, b) => a.p.localeCompare(b.p) || a.b.line - b.b.line);
  list.forEach(({ p, b }) => {
    const t = S.tabs.find((x) => x.path === p);
    const code = t && b.line <= t.model.getLineCount() ? t.model.getLineContent(b.line).trim() : "";
    const tr = document.createElement("tr");
    tr.innerHTML = `<td><input type="checkbox" ${b.on ? "checked" : ""}></td><td><span class="bp-dot ${b.on ? "" : "off"}"></span> ${esc(base(p))}</td><td>${b.line}</td><td class="mono">${esc(code)}</td>`;
    $("input", tr).onchange = (e) => { b.on = e.target.checked; persistBps(); };
    tr.ondblclick = async () => { await openFile(p); goLine(b.line); };
    tr.oncontextmenu = (e) => { e.preventDefault(); popup(e.clientX, e.clientY, [["Delete", () => { S.bps[p] = S.bps[p].filter((x) => x !== b); persistBps(); }], ["Go To Source Code", () => tr.ondblclick()]]); };
    tb.appendChild(tr);
  });
  if (!list.length) tb.innerHTML = `<tr class="dim"><td></td><td colspan="3">No breakpoints. Click in the left margin of a line or press F9.</td></tr>`;
}
function updateDecos() {
  const t = activeTab(); if (!t || !editor) return;
  const d = [];
  const dbg = S.lastDbg, cur = S.mode === "debugging" && dbg && dbg.state === "break" && dbg.line && S.debugPath === t.path ? dbg.line : 0;
  for (const b of S.bps[t.path] || [])
    d.push({ range: new monaco.Range(b.line, 1, b.line, 1), options: { isWholeLine: true, glyphMarginClassName: "bp-glyph" + (b.on ? "" : " off"),
      className: b.on && b.line !== cur ? "bp-line" : "", glyphMarginHoverMessage: { value: b.on ? "Breakpoint" : "Breakpoint (disabled)" }, stickiness: 1 } });
  if (cur) {
    d.push({ range: new monaco.Range(cur, 1, cur, 1), options: { isWholeLine: true, className: "cur-line", glyphMarginClassName: "cur-glyph", zIndex: 10 } });
    (dbg.frames || []).slice(1).filter((f) => f.user && f.line && f.line !== cur).forEach((f) =>
      d.push({ range: new monaco.Range(f.line, 1, f.line, 1), options: { isWholeLine: true, className: "call-line" } }));
  }
  S.decos = editor.deltaDecorations(S.decos, d);
}

// ------------------------------------------------------------------ tool windows
function showPanel(name) {
  if (!$("#p-" + name)) name = "errors";
  $$(".btab").forEach((b) => b.classList.toggle("active", b.dataset.panel === name));
  $$(".panel").forEach((p) => p.classList.toggle("active", p.id === "p-" + name));
  localStorage.setItem("asmlab.panel", name);
  if ($("#bottom").offsetHeight < 80) $("#bottom").style.height = "260px";
  if (name === "console") $("#console").focus();
}
function showSide(name) {
  $$(".stab").forEach((b) => b.classList.toggle("active", b.dataset.side === name));
  $$(".sidepane").forEach((p) => p.classList.toggle("active", p.id === "s-" + name));
  if (name === "reference") $("#refFilter").focus();
}
function log(src, text, clear) {
  if (clear) S.out[src] = "";
  S.out[src] += text;
  if ($("#outSrc").value === src) { $("#outputText").textContent = S.out[src]; $("#outputText").scrollTop = 1e9; }
}
function status(text, cls) {
  $("#stText").textContent = text;
  $("#status").className = cls || (S.mode === "debugging" ? "debugging" : "");
}
function buildReference() {
  const all = Object.entries(DOC).map(([k, v]) => ({ k, sig: v[0], d: v[1], f: v[2], lib: false }))
    .concat(Object.entries(IRV_DOC).map(([k, v]) => ({ k, sig: "call " + v[0], d: v[1], f: v[2], lib: true })));
  const render = () => {
    const q = $("#refFilter").value.trim().toLowerCase();
    const box = $("#reference"); box.innerHTML = "";
    all.filter((x) => !q || x.k.includes(q) || x.d.toLowerCase().includes(q)).forEach((x) => {
      const d = document.createElement("div"); d.className = "refitem";
      d.innerHTML = `<code>${esc(x.sig)}</code>${x.lib ? " <small>Irvine</small>" : ""}<div>${esc(x.d)}</div>${x.f && !x.lib ? `<small>Flags: ${esc(x.f)}</small>` : x.f ? `<small>${esc(x.f)}</small>` : ""}`;
      d.title = "Double-click to insert";
      d.ondblclick = () => { const t = activeTab(); if (!t || t.ro) return; editor.trigger("ref", "type", { text: x.lib ? "call    " + x.sig.slice(5) : x.k }); editor.focus(); };
      box.appendChild(d);
    });
  };
  $("#refFilter").oninput = render; render();
}

// ------------------------------------------------------------------ build / run / debug
async function doBuild(opts) {
  opts = opts || {};
  const t = activeTab();
  if (!t || t.ro) { dialogMsg("Build", "Open an .asm file first."); return null; }
  if (!/\.asm$/i.test(t.path)) { dialogMsg("Build", "Only .asm files can be built (.inc files are included from them)."); return null; }
  if (SET.saveBeforeBuild) await saveAll();
  else if (t.dirty) await save(t, true);
  if (opts.clean) await api("/api/clean", { path: t.path });
  setMode("building");
  $("#outSrc").value = "Build"; if (!opts.quiet) showPanel("output");
  const t0 = Date.now();
  log("Build", `Build started at ${new Date().toLocaleTimeString()}...\n`, true);
  status("Build started...", "building");
  const plat = $("#platform").value;
  const r = await api("/api/build", { path: t.path, kind: plat === "auto" ? null : plat });
  log("Build", r.log + `\n========== Build completed at ${new Date().toLocaleTimeString()} and took ${((Date.now() - t0) / 1000).toFixed(3)} seconds ==========\n`, true);
  S.lastBuildPath = t.path;
  setDiag(t.path, "Build", (r.messages || []).map((m) => Object.assign({}, m, { source: "Build" })));
  setMode("idle");
  if (!r.ok) {
    status("Build failed", "failed");
    if (SET.showErrorsOnFail) { $("#errSource").value = "all"; showPanel("errors"); renderErrors(); }
    return null;
  }
  status("Build succeeded");
  return { path: t.path, kind: r.kind };
}

let runTimer = null;
async function runNoDebug() {
  if (S.mode === "debugging") return;
  const b = await doBuild({ quiet: true }); if (!b) return;
  const r = await api("/api/run", { path: b.path });
  if (r.error) { dialogMsg("Run", r.error); return; }
  if (r.dos) { status("The 16-bit program is running in DOSBox"); log("Build", "The DOS program was started in DOSBox-X.\n"); return; }
  setMode("running"); showPanel("console");
  $("#consoleTitle").textContent = "Program console: " + base(b.path).replace(/\.asm$/i, ".exe");
  status("Running...");
  clearInterval(runTimer);
  let ver = -1;
  runTimer = setInterval(async () => {
    const s = await api("/api/run");
    if (s.version !== ver) { ver = s.version; renderConsole(s); }
    if (s.state !== "running") {
      clearInterval(runTimer); setMode("idle");
      status(`The program has exited with code ${s.exit ?? 0} (0x${(s.exit ?? 0).toString(16)})`);
      renderConsole(s, `\n${base(b.path).replace(/\.asm$/i, ".exe")} exited with code ${s.exit ?? 0}. Press Ctrl+F5 to run it again.`);
    }
  }, 120);
}
const PAL = { default: "#CCCCCC", black: "#0C0C0C", red: "#C50F1F", green: "#13A10E", brown: "#C19C00", blue: "#0037DA", magenta: "#881798",
  cyan: "#3A96DD", white: "#CCCCCC", brightblack: "#767676", brightred: "#E74856", brightgreen: "#16C60C", brightbrown: "#F9F1A5",
  brightblue: "#3B78FF", brightmagenta: "#B4009E", brightcyan: "#61D6D6", brightwhite: "#F2F2F2" };
function renderConsole(s, note) {
  const rows = (s.rows || []).map((row, y) => {
    let x = 0, html = "";
    for (const [txt, fg, bg] of row) {
      let chunk = "";
      for (const ch of txt) { chunk += s.state === "running" && y === s.cursor[0] && x === s.cursor[1] ? `<span class="cur">${esc(ch)}</span>` : esc(ch); x++; }
      const st = (fg !== "default" ? `color:${PAL[fg] || fg};` : "") + (bg !== "default" ? `background:${PAL[bg] || bg};` : "");
      html += st ? `<span style="${st}">${chunk}</span>` : chunk;
    }
    if (s.state === "running" && y === s.cursor[0] && x <= s.cursor[1]) html += " ".repeat(s.cursor[1] - x) + `<span class="cur"> </span>`;
    return html;
  });
  $("#console").innerHTML = rows.join("\n") + (note ? `\n<span class="note">${esc(note)}</span>` : "");
  $("#console").scrollTop = 1e9;
}

let dbgTimer = null;
async function startDebug(mode, extraBp) {
  const b = await doBuild({ quiet: true }); if (!b) return;
  S.tempBp = extraBp || null;
  const bps = enabledBps(b.path).concat(extraBp ? [extraBp] : []);
  const r = await api("/api/debug/start", { path: b.path, breakpoints: bps, mode: mode === "run" && bps.length ? "run" : "step" });
  if (r.error) { dialogMsg("Debug", r.error); return; }
  S.debugPath = b.path; S.lastDbg = null; S.prevDbg = null;
  setMode("debugging");
  status("Starting the debugger...");
  log("Debug", `'${base(b.path).replace(/\.asm$/i, ".exe")}' (${S.kinds[b.kind]}): debugging started.\n`, true);
  $("#console").innerHTML = b.kind === "dos"
    ? `<span class="note">The 16-bit program runs in the DOSBox-X window: its output appears there, and keyboard input goes there. AsmLab controls it through the DOSBox-X debugger.</span>`
    : `<span class="note">The program runs under the debugger. Its console output appears with Start Without Debugging (Ctrl+F5).</span>`;
  if (b.kind === "dos") status("Starting DOSBox-X with the debugger...");
  if (SET.openRegistersOnBreak) showPanel("autos");
  pollDebug();
}
function pollDebug() {
  clearInterval(dbgTimer);
  dbgTimer = setInterval(async () => {
    const s = await api("/api/debug");
    if (s.state === "none") return;
    const changed = !S.lastDbg || S.lastDbg.state !== s.state || S.lastDbg.line !== s.line || JSON.stringify(S.lastDbg.regs) !== JSON.stringify(s.regs);
    if (changed && s.state === "break") { S.prevDbg = S.lastDbg && S.lastDbg.state === "break" ? S.lastDbg : S.prevDbg; }
    S.lastDbg = s;
    if (changed) {
      renderDebug(s);
      if (s.state === "break") {
        if (S.tempBp && s.line === S.tempBp) { S.tempBp = null; sendBps(); }
        status(`Break at line ${s.line}${s.proc ? " in " + s.proc : ""}`, "debugging");
        if (S.active !== S.debugPath) await openFile(S.debugPath);
        updateDecos();
        if (s.line) editor.revealLineInCenterIfOutsideViewport(s.line);
        log("Debug", `Break at line ${s.line}${s.proc ? " (" + s.proc + ")" : ""}\n`);
      } else if (s.state === "running" || s.state === "starting") status(s.state === "starting" ? "Starting the debugger..." : "Running...", "debugging");
    }
    if (s.state === "ended") {
      clearInterval(dbgTimer);
      log("Debug", (s.error ? "Error: " + s.error + "\n" : "") + `The program has exited.\n`);
      S.tempBp = null;
      setMode("idle"); status("Ready"); updateDecos();
    }
  }, 150);
}
function fmtVal(v, size, hex, type) {
  if (v === null || v === undefined) return "??";
  if (hex) return "0x" + v.toString(16).toUpperCase().padStart(size * 2, "0");
  if (/^s/.test(type)) { const bits = size * 8; if (v >= 2 ** (bits - 1)) v -= 2 ** bits; }
  return String(v);
}
const FLAG_NAMES = { CF: "Carry", PF: "Parity", AF: "Auxiliary carry", ZF: "Zero", SF: "Sign", TF: "Trap", IF: "Interrupt enable", DF: "Direction", OF: "Overflow" };
function renderDebug(s) {
  const hex = $("#hexMode").checked;
  const x64 = s.x64 || s.regs.length > 12;
  const prevFlags = S.prevDbg && S.prevDbg.flags;
  const stopped = s.state === "break";
  $("#regs").innerHTML = s.regs.length && stopped
    ? s.regs.map((r) => `<span class="r ${x64 ? "x64" : ""} ${r.changed && SET.highlightChanged ? "chg" : ""}" title="${esc(r.name)} = ${r.value ? BigInt("0x" + r.value).toString() : "?"}">${r.name.padEnd(6, " ")}= <span class="v">${hex ? r.value || "?" : r.value ? BigInt("0x" + r.value).toString() : "?"}</span></span>`).join("")
      + `<div class="flags">${Object.entries(s.flags).map(([k, v]) => `<span class="flag ${prevFlags && prevFlags[k] !== v && SET.highlightChanged ? "chg" : ""}" title="${FLAG_NAMES[k]} flag">${k} = ${v}</span>`).join("")}</div>`
    : `<div class="empty">Registers appear when the program is paused (step or breakpoint).</div>`;
  // Autos
  const tb = $("#watchTable tbody"); tb.innerHTML = "";
  for (const v of s.vars || []) {
    let val;
    if (v.type === "byte" && v.count > 1 && v.values.every((b) => b !== null) && v.values.filter((b) => b >= 32 && b < 127).length >= v.values.length - 2) {
      val = `"${String.fromCharCode(...v.values.filter((b) => b !== 0))}"`;
    } else {
      const parts = v.values.slice(0, 16).map((x) => fmtVal(x, v.size, hex, v.type));
      val = v.count > 1 ? `{${parts.join(", ")}${v.count > 16 ? ", ..." : ""}}` : parts[0];
    }
    const tr = document.createElement("tr");
    if (v.changed && SET.highlightChanged) tr.className = "chg";
    tr.innerHTML = `<td>${esc(v.name)}</td><td class="mono val">${esc(val)}</td><td>${esc(v.type.toUpperCase())}${v.count > 1 ? `[${v.count}]` : ""}</td><td class="mono">0x${v.addr}</td>`;
    tr.ondblclick = () => { $("#memAddr").value = v.name; showPanel("memory"); renderMemory(); };
    tb.appendChild(tr);
  }
  if (!(s.vars || []).length) tb.innerHTML = `<tr class="dim"><td colspan="4">Variables from .data appear while debugging.</td></tr>`;
  renderMemory(); renderStack(s); renderCallStack(s);
}
function renderMemory() {
  const s = S.lastDbg, box = $("#memory");
  if (!s || !s.memory || s.state !== "break") { box.innerHTML = `<span class="empty">Memory appears when the program is paused. It shows the .data section.</span>`; return; }
  const baseAddr = parseInt(s.memory.base, 16), bytes = s.memory.bytes;
  const prev = S.prevDbg && S.prevDbg.memory && S.prevDbg.memory.base === s.memory.base ? S.prevDbg.memory.bytes : null;
  const cols = +$("#memCols").value, unit = +$("#memUnit").value;
  const varAt = {}; (s.vars || []).forEach((v) => { const a = parseInt(v.addr, 16); for (let i = 0; i < v.size * Math.min(v.count, 64); i++) varAt[a + i] = v.name; });
  let hl = null;
  const q = $("#memAddr").value.trim();
  if (q) {
    const v = (s.vars || []).find((x) => x.name.toLowerCase() === q.toLowerCase());
    const a = v ? parseInt(v.addr, 16) : parseInt(q.replace(/^0x|h$/gi, ""), 16);
    if (!isNaN(a)) hl = [a, a + (v ? v.size * Math.min(v.count, 64) : 1)];
  }
  let out = "";
  for (let off = 0; off < bytes.length; off += cols) {
    const a = baseAddr + off;
    let hexs = "", asc = "";
    for (let i = 0; i < cols; i += unit) {
      const grp = [];
      let chg = false, isHl = false, name = "";
      for (let j = 0; j < unit; j++) {
        const k = off + i + j, b = bytes[k];
        grp.push(b === undefined || b === null ? "??" : b.toString(16).toUpperCase().padStart(2, "0"));
        if (prev && prev[k] !== b) chg = true;
        if (hl && a + i + j >= hl[0] && a + i + j < hl[1]) isHl = true;
        name = name || varAt[a + i + j] || "";
      }
      if (unit > 1) grp.reverse();
      const cls = [chg && SET.highlightChanged ? "chg" : "", isHl ? "var" : ""].join(" ").trim();
      hexs += `<span ${cls ? `class="${cls}"` : ""} ${name ? `title="${esc(name)}"` : ""}>${grp.join("")}</span> `;
    }
    for (let i = 0; i < cols; i++) { const b = bytes[off + i]; asc += b === undefined ? " " : b >= 32 && b < 127 ? esc(String.fromCharCode(b)) : "."; }
    out += `<span class="a">0x${a.toString(16).toUpperCase().padStart(8, "0")}</span>  ${hexs} <span class="asc">${asc}</span>\n`;
  }
  box.innerHTML = out;
}
function renderStack(s) {
  const tb = $("#stackTable tbody"); tb.innerHTML = "";
  if (!s.stack || !s.stack.length || s.state !== "break") { tb.innerHTML = `<tr class="dim"><td colspan="4">The stack appears when the program is paused.</td></tr>`; return; }
  const sp = (s.regs.find((r) => r.name === "ESP" || r.name === "RSP") || {}).value, bp = (s.regs.find((r) => r.name === "EBP" || r.name === "RBP") || {}).value;
  const spName = s.bits === 16 ? "SP" : s.x64 ? "RSP" : "ESP", bpName = s.bits === 16 ? "BP" : s.x64 ? "RBP" : "EBP";
  s.stack.forEach((e) => {
    const notes = [];
    const lo = (h) => parseInt(String(h).split(":").pop(), 16) & (s.bits === 16 ? 0xFFFF : 0xFFFFFFFF);
    if (sp && parseInt(e.addr, 16) === lo(sp)) notes.push("← " + spName + " (top of stack)");
    if (bp && parseInt(e.addr, 16) === lo(bp)) notes.push("← " + bpName);
    const fr = (s.frames || []).find((f) => f.user && f.addr && lo(f.addr) === parseInt(e.value, 16) && f !== s.frames[0]);
    if (fr) notes.push(`return address → line ${fr.line} (${fr.name.replace(/^.*!/, "")})`);
    const v = (s.vars || []).find((x) => parseInt(x.addr, 16) === parseInt(e.value, 16));
    if (v) notes.push("OFFSET " + v.name);
    const tr = document.createElement("tr");
    const n = BigInt("0x" + e.value), w = BigInt(s.bits || (s.x64 ? 64 : 32));
    const sd = n >= (1n << (w - 1n)) ? n - (1n << w) : n;
    tr.innerHTML = `<td class="mono">0x${e.addr}</td><td class="mono">${e.value}</td><td class="mono">${sd}</td><td>${esc(notes.join("; "))}</td>`;
    tb.appendChild(tr);
  });
}
function renderCallStack(s) {
  const tb = $("#csTable tbody"); tb.innerHTML = "";
  if (!s.frames || !s.frames.length || s.state !== "break") { tb.innerHTML = `<tr class="dim"><td colspan="4">The call stack appears when the program is paused.</td></tr>`; return; }
  s.frames.forEach((f, i) => {
    const tr = document.createElement("tr");
    if (!f.user) tr.className = "dim";
    tr.innerHTML = `<td>${i === 0 ? '<span class="cs-cur"></span>' : ""}</td><td>${esc(f.name)}${f.user ? "" : " [External Code]"}</td><td>${f.line || ""}</td><td class="mono">${f.addr.includes(":") ? "" : "0x"}${esc(f.addr)}</td>`;
    if (f.line) tr.ondblclick = () => goLine(f.line);
    tb.appendChild(tr);
  });
}
function debugValue(word) {
  const s = S.lastDbg;
  if (S.mode !== "debugging" || !s || s.state !== "break") return null;
  const w = word.toUpperCase();
  const r = s.regs.find((x) => x.name === w);
  if (r && r.value) { const n = BigInt("0x" + r.value); return `${w} = 0x${r.value} = ${n}`; }
  const sub = { AX: ["EAX", 4], BX: ["EBX", 4], CX: ["ECX", 4], DX: ["EDX", 4], SI: ["ESI", 4], DI: ["EDI", 4], AL: ["EAX", 2], BL: ["EBX", 2], CL: ["ECX", 2], DL: ["EDX", 2],
    AH: ["EAX", 2, 8], BH: ["EBX", 2, 8], CH: ["ECX", 2, 8], DH: ["EDX", 2, 8], EAX: ["RAX", 8], EBX: ["RBX", 8], ECX: ["RCX", 8], EDX: ["RDX", 8], ESI: ["RSI", 8], EDI: ["RDI", 8] }[w];
  if (sub) {
    const full = s.regs.find((x) => x.name === sub[0]);
    if (full && full.value) { const n = (BigInt("0x" + full.value) >> BigInt(sub[2] || 0)) & ((1n << BigInt(sub[1] * 4)) - 1n); return `${w} = 0x${n.toString(16).toUpperCase().padStart(sub[1], "0")} = ${n}`; }
  }
  const v = (s.vars || []).find((x) => x.name.toLowerCase() === word.toLowerCase());
  if (v) return `${v.name} = ${v.values.slice(0, 16).map((x) => fmtVal(x, v.size, $("#hexMode").checked, v.type)).join(", ")}${v.count > 16 ? ", ..." : ""}`;
  if (FLAG_NAMES[w] && s.flags) return `${w} = ${s.flags[w]} (${FLAG_NAMES[w]} flag)`;
  return null;
}
async function dbgCmd(c) {
  if (S.mode !== "debugging") return;
  if (!S.lastDbg || S.lastDbg.state !== "break") { if (c !== "stop") return; }
  await api("/api/debug/cmd", { cmd: c, breakpoints: enabledBps(S.debugPath).concat(S.tempBp ? [S.tempBp] : []) });
  if (c !== "stop") { S.lastDbg = Object.assign({}, S.lastDbg, { state: "running" }); updateDecos(); status("Running...", "debugging"); }
}
function setMode(m) {
  S.mode = m;
  const dbg = m === "debugging";
  document.body.classList.toggle("debugging", dbg);
  $("#dbgtools").classList.toggle("off", !dbg);
  $("#startLabel").textContent = dbg ? "Continue" : "Local Windows Debugger";
  $("#status").className = dbg ? "debugging" : m === "building" ? "building" : "";
  $$(".tb").forEach((b) => { if (["build", "runNoDebug"].includes(b.dataset.cmd)) b.disabled = m === "building" || dbg || m === "running"; });
  if (editor) editor.updateOptions({ readOnly: dbg || !!(activeTab() || {}).ro });
  if (!dbg && $(".btab.dbg.active") && !SET.debugWindowsAlways) showPanel("output");
}

// ------------------------------------------------------------------ commands
const tr = (id) => () => { editor.focus(); editor.trigger("menu", id, null); };
const cmd = {
  async newFile(folder) {
    const sel = S.selected || "";
    folder = typeof folder === "string" ? folder : (S.folders.map((f) => f.path).find((f) => sel.startsWith(f)) ? (/\.\w+$/.test(sel) ? sel.replace(/[\\/][^\\/]+$/, "") : sel) : (S.folders[0] || {}).path);
    const v = await formDlg("Add New File", [["name", "Name (without .asm)", "program"],
      ["kind", "Template", "x86", [["x86", "Console program, 32-bit (Irvine32)"], ["x64", "Console program, 64-bit"], ["dos", "DOS program, 16-bit (Irvine16, DOSBox)"], ["empty", "Empty Irvine32 program"]]],
      ["folder", "Location", folder]]);
    if (!v) return;
    const r = await api("/api/new", v);
    if (r.error) return dialogMsg("Add New File", r.error);
    await refreshTree(); openFile(r.path);
  },
  async addFolder() {
    let v;
    if (window.pywebview) { const f = await window.pywebview.api.pick_folder(); if (!f) return; v = { folder: f }; }
    else { v = await formDlg("Open Folder", [["folder", "Folder path (for example ~/Documents/asm)", "~/"]]); if (!v) return; }
    const r = await api("/api/folder", v);
    if (r.error) return dialogMsg("Open Folder", r.error);
    refreshTree();
  },
  async openFileDlg() {
    if (!window.pywebview) {
      const v = await formDlg("Open File", [["path", "Full path of the .asm file", ""]]); if (!v || !v.path) return;
      return cmd.openPath(v.path.trim());
    }
    const f = await window.pywebview.api.pick_file(); if (!f) return;
    cmd.openPath(f);
  },
  async openPath(f) {
    if (!S.folders.some((x) => f.startsWith(x.path + "/") || f.startsWith(x.path + "\\"))) { await api("/api/folder", { folder: f.replace(/[\\/][^\\/]+$/, "") }); await refreshTree(); }
    openFile(f);
  },
  async openSample() {
    const p = allFiles().find((x) => /(expression32|expresie32)\.asm$/.test(x));
    if (p) openFile(p); else cmd.newFile();
  },
  save: () => save(), saveAll, refresh: () => refreshTree(),
  collapseAll: () => { S.expanded.clear(); S.folders.forEach((f) => S.expanded.add(f.path)); saveExpanded(); renderTree(); },
  undo: tr("undo"), redo: tr("redo"),
  cut: () => { editor.focus(); document.execCommand("cut"); }, copy: () => { editor.focus(); document.execCommand("copy"); },
  paste: async () => { editor.focus(); try { const t = await navigator.clipboard.readText(); editor.trigger("menu", "type", { text: t }); } catch (e) { document.execCommand("paste"); } },
  selectAll: tr("editor.action.selectAll"),
  find: tr("actions.find"), replace: tr("editor.action.startFindReplaceAction"), gotoLine: tr("editor.action.gotoLine"),
  gotoSymbol: tr("editor.action.quickOutline"), gotoDef: tr("editor.action.revealDefinition"), peekDef: tr("editor.action.peekDefinition"),
  findRefs: tr("editor.action.goToReferences"), rename: tr("editor.action.rename"), quickFix: tr("editor.action.quickFix"),
  comment: tr("editor.action.addCommentLine"), uncomment: tr("editor.action.removeCommentLine"), toggleComment: tr("editor.action.commentLine"),
  duplicate: tr("editor.action.copyLinesDownAction"), deleteLine: tr("editor.action.deleteLines"),
  moveUp: tr("editor.action.moveLinesUpAction"), moveDown: tr("editor.action.moveLinesDownAction"),
  foldAll: tr("editor.foldAll"), unfoldAll: tr("editor.unfoldAll"), suggest: tr("editor.action.triggerSuggest"),
  upper: tr("editor.action.transformToUppercase"), lower: tr("editor.action.transformToLowercase"),
  formatDoc() { const t = activeTab(); if (!t || t.ro) return; editor.focus(); editor.getAction("editor.action.formatDocument").run().then(() => status("Document formatted")); },
  formatSel: tr("editor.action.formatSelection"),
  explain() {
    const w = editor.getModel() && editor.getModel().getWordAtPosition(editor.getPosition());
    showSide("reference"); $("#refFilter").value = w ? w.word.toLowerCase() : ""; $("#refFilter").oninput();
  },
  toggleWrap() { SET.wordWrap = SET.wordWrap === "off" ? "on" : "off"; applySettings(); },
  toggleWhitespace() { SET.renderWhitespace = SET.renderWhitespace === "none" ? "all" : "none"; applySettings(); },
  toggleMinimap() { SET.minimap = !SET.minimap; applySettings(); },
  zoomIn() { SET.fontSize = Math.min(40, +SET.fontSize + 1); applySettings(); }, zoomOut() { SET.fontSize = Math.max(8, +SET.fontSize - 1); applySettings(); },
  zoomReset() { SET.fontSize = DEFAULTS.fontSize; applySettings(); },
  theme(t) { SET.theme = t; applySettings(); },
  fullScreen() { if (window.pywebview) window.pywebview.api.fullscreen(); else if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen(); },
  build: () => doBuild(), rebuild: () => doBuild({ clean: true }),
  async clean() { const t = activeTab(); if (!t || t.ro) return; await api("/api/clean", { path: t.path }); setDiag(t.path, "Build", []); log("Build", `========== Clean: ${t.name} succeeded ==========\n`, true); status("Clean succeeded"); },
  async checkNow() { const t = activeTab(); if (!t || t.ro) return; await runLive(t); runAnalysis(t); $("#errSource").value = "all"; showPanel("errors"); renderErrors();
    const d = allDiag(t.path); status(d.some((x) => x.sev === "error") ? "Check found errors" : "Check succeeded: no errors"); },
  analyzeNow() { const t = activeTab(); if (!t || t.ro) return; runAnalysis(t); $("#errSource").value = "Code Analysis"; showPanel("errors"); renderErrors(); status("Code Analysis completed"); },
  runNoDebug,
  debugContinue: () => (S.mode === "debugging" ? dbgCmd("cont") : S.mode === "idle" ? startDebug("run") : null),
  stepInto: () => (S.mode === "debugging" ? dbgCmd("step") : S.mode === "idle" ? startDebug("step") : null),
  stepOver: () => (S.mode === "debugging" ? dbgCmd("over") : S.mode === "idle" ? startDebug("step") : null),
  stepOut: () => (S.mode === "debugging" ? dbgCmd("out") : null),
  runToCursor() {
    const t = activeTab(); if (!t || t.ro) return;
    const line = editor.getPosition().lineNumber;
    if (S.mode === "debugging") { if (S.debugPath !== t.path) return; S.tempBp = line; dbgCmd("cont"); }
    else if (S.mode === "idle") startDebug("run", line);
  },
  showNext() { const s = S.lastDbg; if (s && s.line) { if (S.active !== S.debugPath) openFile(S.debugPath).then(() => goLine(s.line)); else goLine(s.line); } },
  async debugStop() { await dbgCmd("stop"); },
  async debugRestart() { if (S.mode === "debugging") { await api("/api/debug/cmd", { cmd: "stop" }); clearInterval(dbgTimer); setMode("idle"); } startDebug("run"); },
  runStop: () => api("/api/run/stop", {}),
  toggleBp: () => editor.getModel() && toggleBp(editor.getPosition().lineNumber),
  enableBp() { const t = activeTab(); if (!t) return; const b = (S.bps[t.path] || []).find((x) => x.line === editor.getPosition().lineNumber); if (b) { b.on = !b.on; persistBps(); } },
  deleteAllBps: async () => { if (await choiceDlg("AsmLab", "Do you want to delete all breakpoints?", ["Yes", "No"]) === "Yes") { S.bps = {}; persistBps(); } },
  toggleAllBps() { const all = Object.values(S.bps).flat(); const on = !all.every((b) => b.on); all.forEach((b) => (b.on = on)); persistBps(); },
  async listing() {
    const t = activeTab(); if (!t || t.ro) return;
    let r = await api("/api/listing?path=" + encodeURIComponent(t.path));
    if (r.error) { if (!(await doBuild({ quiet: true }))) return; r = await api("/api/listing?path=" + encodeURIComponent(t.path)); }
    if (r.error) return dialogMsg("Listing", r.error);
    openVirtual(t.name.replace(/\.asm$/i, /^Microsoft/.test(r.content) ? ".lst" : ".dis"), r.content);
  },
  closeTab: () => S.active && closeTab(S.active),
  async closeAll() { for (const t of [...S.tabs]) await closeTab(t.path); },
  async closeOthers(keep) { keep = keep || S.active; for (const t of [...S.tabs]) if (t.path !== keep) await closeTab(t.path); },
  resetLayout() { $("#bottom").style.height = "260px"; $("#side").style.width = "290px"; $("#side").classList.remove("hidden"); showSide("explorer"); showPanel("errors"); },
  toggleSide() { $("#side").classList.toggle("hidden"); $(".splitter.v").classList.toggle("hidden"); },
  clearOutput() { S.out[$("#outSrc").value] = ""; $("#outputText").textContent = ""; },
  clearConsole() { $("#console").innerHTML = ""; },
  view: (p) => showPanel(p), side: (p) => { $("#side").classList.remove("hidden"); showSide(p); },
  options: (page) => optionsDlg(page), converter: (fromCursor) => converterDlg(fromCursor), ascii: () => asciiDlg(), errorCodes: () => errorCodesDlg(),
  about: () => dialogMsg("About AsmLab", "AsmLab 1.2\nMASM assembly IDE for macOS and Windows.\n\nAssembler: Microsoft Macro Assembler (ml.exe) and llvm-ml (x64)\nLinker: lld-link (Win32/Win64), LINK16 (DOS)\nLibraries: Irvine32, Irvine64, Irvine16\nRun: built-in console, DOSBox-X (16-bit)\nDebugger: winedbg or cdb (Windows programs), DOSBox-X debugger (16-bit DOS)\nEditor: Monaco\nFonts: Cascadia, JetBrains Mono, Fira Code (SIL Open Font License)"),
  keys: () => dialogMsg("Keyboard Shortcuts", [
    ["F5", "Start Debugging / Continue"], ["Ctrl+F5", "Start Without Debugging"], ["Shift+F5", "Stop Debugging"], ["Ctrl+Shift+F5", "Restart"],
    ["F10 / F11 / Shift+F11", "Step Over / Into / Out"], ["Ctrl+F10", "Run To Cursor"], ["F9 / Ctrl+F9", "Toggle / Enable breakpoint"], ["Ctrl+Shift+F9", "Delete all breakpoints"],
    ["Ctrl+Shift+B", "Build"], ["Ctrl+F7", "Check syntax (assemble only)"], ["Shift+Alt+F, Ctrl+K Ctrl+D", "Format Document"],
    ["Ctrl+K Ctrl+C / Ctrl+K Ctrl+U", "Comment / Uncomment"], ["F12 / Shift+F12", "Go To Definition / Find All References"], ["F2", "Rename symbol"],
    ["Ctrl+.", "Quick fix (light bulb)"], ["Ctrl+Shift+O", "Go To Symbol"], ["Ctrl+G", "Go To Line"], ["Ctrl+F / Ctrl+H", "Find / Replace"], ["Ctrl+Space", "IntelliSense"],
    ["Ctrl+Shift+/", "Explain the instruction under the cursor"], ["Ctrl+S / Ctrl+Shift+S", "Save / Save All"], ["Ctrl+N / Ctrl+O / Ctrl+W", "New / Open / Close"],
  ].map(([k, v]) => k.padEnd(30) + v).join("\n") + "\n\nOn a Mac, press the F keys together with fn, and Cmd works wherever Ctrl is listed.", true),
};

const RECENT_MENU = () => {
  const r = JSON.parse(localStorage.getItem("asmlab.recent") || "[]");
  return r.length ? r.slice(0, 10).map((p, i) => [`${i + 1} ${base(p)}`, () => openFile(p), "", p]) : [["(none)", null]];
};
const THEME_MENU = () => [["Dark", () => cmd.theme("dark"), "", null, SET.theme === "dark"], ["Light", () => cmd.theme("light"), "", null, SET.theme === "light"],
  ["Blue", () => cmd.theme("blue"), "", null, SET.theme === "blue"], ["High Contrast", () => cmd.theme("hc"), "", null, SET.theme === "hc"]];
const MENUS = {
  file: () => [["New File...", "newFile", "Ctrl+N"], ["Open File...", "openFileDlg", "Ctrl+O"], ["Open Folder...", "addFolder"], ["Recent Files", RECENT_MENU], ["-"],
    ["Save", "save", "Ctrl+S"], ["Save All", "saveAll", "Ctrl+Shift+S"], ["-"], ["Close", "closeTab", "Ctrl+W"], ["Close All Documents", "closeAll"], ["-"],
    ["Start Without Debugging", "runNoDebug", "Ctrl+F5"]],
  edit: () => [["Undo", "undo", "Ctrl+Z"], ["Redo", "redo", "Ctrl+Y"], ["-"], ["Cut", "cut", "Ctrl+X"], ["Copy", "copy", "Ctrl+C"], ["Paste", "paste", "Ctrl+V"], ["Select All", "selectAll", "Ctrl+A"], ["-"],
    ["Find...", "find", "Ctrl+F"], ["Replace...", "replace", "Ctrl+H"], ["Go To Line...", "gotoLine", "Ctrl+G"], ["Go To Symbol...", "gotoSymbol", "Ctrl+Shift+O"], ["-"],
    ["Go To Definition", "gotoDef", "F12"], ["Peek Definition", "peekDef", "Alt+F12"], ["Find All References", "findRefs", "Shift+F12"], ["Rename...", "rename", "F2"], ["Quick Actions and Refactorings...", "quickFix", "Ctrl+."], ["-"],
    ["IntelliSense", () => [["List Members / Complete Word", "suggest", "Ctrl+Space"], ["Explain Instruction", "explain", "Ctrl+Shift+/"]]],
    ["Advanced", () => [["Format Document", "formatDoc", "Shift+Alt+F"], ["Format Selection", "formatSel", "Ctrl+K, Ctrl+F"], ["-"],
      ["Make Uppercase", "upper", "Ctrl+Shift+U"], ["Make Lowercase", "lower", "Ctrl+U"], ["-"], ["Comment Selection", "comment", "Ctrl+K, Ctrl+C"], ["Uncomment Selection", "uncomment", "Ctrl+K, Ctrl+U"],
      ["Toggle Line Comment", "toggleComment", "Ctrl+/"], ["-"], ["Duplicate Line", "duplicate", "Shift+Alt+Down"], ["Delete Line", "deleteLine", "Ctrl+Shift+K"],
      ["Move Line Up", "moveUp", "Alt+Up"], ["Move Line Down", "moveDown", "Alt+Down"], ["-"], ["View White Space", "toggleWhitespace", "", null, SET.renderWhitespace !== "none"], ["Word Wrap", "toggleWrap", "Alt+Z", null, SET.wordWrap !== "off"]]],
    ["Outlining", () => [["Collapse to Definitions", "foldAll", "Ctrl+M, Ctrl+O"], ["Expand All", "unfoldAll", "Ctrl+M, Ctrl+L"]]]],
  view: () => [["Solution Explorer", () => cmd.side("explorer"), "Ctrl+Alt+L"], ["Outline", () => cmd.side("outline")], ["Instruction Reference", () => cmd.side("reference")], ["-"],
    ["Error List", "view:errors", "Ctrl+\\, E"], ["Output", "view:output", "Ctrl+Alt+O"], ["Console", "view:console"], ["-"],
    ["Toggle Side Panel", "toggleSide"], ["Full Screen", "fullScreen", "Shift+Alt+Enter"], ["-"], ["Zoom In", "zoomIn", "Ctrl+="], ["Zoom Out", "zoomOut", "Ctrl+-"], ["Reset Zoom", "zoomReset", "Ctrl+0"],
    ["Minimap", "toggleMinimap", "", null, SET.minimap], ["Color Theme", THEME_MENU]],
  build: () => [["Build " + ((activeTab() && !activeTab().ro && activeTab().name) || "File"), "build", "Ctrl+Shift+B"], ["Rebuild", "rebuild", "Ctrl+Alt+F7"], ["Clean", "clean"], ["-"],
    ["Check Syntax (Assemble Only)", "checkNow", "Ctrl+F7"], ["Run Code Analysis", "analyzeNow", "Alt+F11"], ["-"], ["View Listing (.lst)", "listing"],
    ["Platform", () => [["Auto (detect from code)", () => setPlatform("auto"), "", null, $("#platform").value === "auto"], ["x86 (32-bit)", () => setPlatform("x86"), "", null, $("#platform").value === "x86"],
      ["x64 (64-bit)", () => setPlatform("x64"), "", null, $("#platform").value === "x64"], ["DOS (16-bit)", () => setPlatform("dos"), "", null, $("#platform").value === "dos"]]]],
  debug: () => [["Windows", () => [["Breakpoints", "view:breakpoints", "Ctrl+Alt+B"], ["Autos", "view:autos"], ["Registers", "view:registers", "Ctrl+Alt+G"], ["Memory 1", "view:memory", "Ctrl+Alt+M"],
      ["Stack", "view:stack"], ["Call Stack", "view:callstack", "Ctrl+Alt+C"], ["Output", "view:output"]]], ["-"],
    [S.mode === "debugging" ? "Continue" : "Start Debugging", "debugContinue", "F5"], ["Start Without Debugging", "runNoDebug", "Ctrl+F5"],
    ["Stop Debugging", S.mode === "debugging" ? "debugStop" : null, "Shift+F5"], ["Restart", "debugRestart", "Ctrl+Shift+F5"], ["-"],
    ["Step Into", "stepInto", "F11"], ["Step Over", "stepOver", "F10"], ["Step Out", S.mode === "debugging" ? "stepOut" : null, "Shift+F11"], ["Run To Cursor", "runToCursor", "Ctrl+F10"],
    ["Show Next Statement", S.mode === "debugging" ? "showNext" : null], ["-"],
    ["Toggle Breakpoint", "toggleBp", "F9"], ["Enable / Disable Breakpoint", "enableBp", "Ctrl+F9"], ["Delete All Breakpoints", "deleteAllBps", "Ctrl+Shift+F9"], ["-"],
    ["Options...", () => cmd.options("debugging")]],
  tools: () => [["Number Converter...", "converter"], ["ASCII Table...", "ascii"], ["Code Snippets", () => [["Insert Snippet...", "suggest", "Ctrl+K, Ctrl+X"]]], ["-"], ["Options...", "options"]],
  window: () => [["Close All Documents", "closeAll"], ["Close All But This", () => cmd.closeOthers()], ["Reset Window Layout", "resetLayout"], ["-"],
    ...S.tabs.map((t, i) => [`${i + 1} ${t.name}`, () => activate(t.path), "", null, t.path === S.active])],
  help: () => [["Instruction Reference", () => cmd.side("reference")], ["MASM Error Codes", "errorCodes"], ["Keyboard Shortcuts", "keys"], ["-"], ["About AsmLab", "about"]],
};
function setPlatform(p) { $("#platform").value = p; updateKind(); S.tabs.forEach((t) => scheduleCheck(t, true)); }
function run(name) {
  if (!name) return;
  if (typeof name === "function") return name();
  if (name.startsWith("view:")) return cmd.view(name.slice(5));
  cmd[name] && cmd[name]();
}
function popup(x, y, items, sub) {
  const p = sub ? $("#subPop") : $("#menuPop");
  if (!sub) $("#subPop").style.display = "none";
  p.innerHTML = "";
  for (const it of items) {
    if (it[0] === "-") { p.insertAdjacentHTML("beforeend", `<div class="ms"></div>`); continue; }
    const [label, act, key, title, checked] = it;
    const isSub = typeof act === "function" && act.length === 0 && /^(Recent Files|IntelliSense|Advanced|Outlining|Color Theme|Platform|Windows|Code Snippets)$/.test(label);
    const d = document.createElement("div");
    d.className = "mi" + (act ? "" : " dis") + (checked ? " chk" : "") + (isSub ? " sub" : "");
    d.innerHTML = `<span>${esc(label)}</span>${key ? `<span class="k">${esc(key)}</span>` : ""}`;
    if (title) d.title = title;
    if (isSub) {
      d.onmouseenter = () => { $$(".mi.open", p).forEach((x) => x.classList.remove("open")); d.classList.add("open"); const r = d.getBoundingClientRect(); popup(r.right - 2, r.top - 3, act(), true); };
    } else {
      d.onmouseenter = () => { if (!sub) { $("#subPop").style.display = "none"; $$(".mi.open", p).forEach((x) => x.classList.remove("open")); } };
      d.onclick = () => { hidePop(); run(act); };
    }
    p.appendChild(d);
  }
  p.style.display = "block";
  p.style.left = Math.max(0, Math.min(x, innerWidth - p.offsetWidth - 4)) + "px";
  p.style.top = Math.max(0, Math.min(y, innerHeight - p.offsetHeight - 4)) + "px";
}
function hidePop() { $("#menuPop").style.display = "none"; $("#subPop").style.display = "none"; $$(".menu").forEach((m) => m.classList.remove("open")); }

// ------------------------------------------------------------------ dialogs
function openDialog(title, html, opts) {
  opts = opts || {};
  if (editor) { editor.trigger("dlg", "hideSuggestWidget"); document.activeElement && document.activeElement.blur(); }
  const D = $("#dialog"); D.classList.remove("hidden");
  $(".dbox", D).className = "dbox" + (opts.wide ? " wide" : "");
  $(".dtitle span", D).textContent = title;
  $(".dbody", D).innerHTML = html;
  $(".ok", D).textContent = opts.ok || "OK";
  $(".cancel", D).textContent = opts.cancel || "Cancel";
  $(".cancel", D).style.display = opts.noCancel ? "none" : "";
  return D;
}
function closeDialog() { $("#dialog").classList.add("hidden"); }
function formDlg(title, fields) {
  return new Promise((res) => {
    const D = openDialog(title, fields.map(([k, label, def, opts]) => `<label class="f">${esc(label)}</label>` + (opts
      ? `<select name="${k}">${opts.map(([v, t]) => `<option value="${v}" ${v === def ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>`
      : `<input name="${k}" value="${esc(def || "")}" spellcheck="false">`)).join(""));
    const inp = $(".dbody input", D); if (inp) { inp.focus(); inp.select(); }
    const done = (ok) => { closeDialog(); if (!ok) return res(null); const v = {}; $$(".dbody [name]", D).forEach((e) => (v[e.name] = e.value)); res(v); };
    $(".ok", D).onclick = () => done(true); $(".cancel", D).onclick = $(".dx", D).onclick = () => done(false);
    D.onkeydown = (e) => { if (e.key === "Enter") done(true); if (e.key === "Escape") done(false); };
  });
}
function dialogMsg(title, text, mono) {
  const D = openDialog(title, `<div style="white-space:pre-wrap;line-height:1.5;${mono ? "font-family:var(--code-font)" : ""}">${esc(text)}</div>`, { noCancel: true, wide: false });
  $(".ok", D).onclick = $(".dx", D).onclick = closeDialog;
  D.onkeydown = (e) => { if (e.key === "Enter" || e.key === "Escape") closeDialog(); };
  $(".ok", D).focus();
}
function choiceDlg(title, text, buttons) {
  return new Promise((res) => {
    const D = openDialog(title, `<div style="padding:4px 0 8px">${esc(text)}</div>`, { ok: buttons[0], cancel: buttons[buttons.length - 1] });
    const extra = buttons.length > 2 ? buttons[1] : null;
    $$(".dbtns .extra", D).forEach((b) => b.remove());
    if (extra) { const b = document.createElement("button"); b.className = "extra"; b.textContent = extra; $(".cancel", D).before(b); b.onclick = () => { closeDialog(); b.remove(); res(extra); }; }
    const done = (v) => { closeDialog(); $$(".dbtns .extra", D).forEach((b) => b.remove()); res(v); };
    $(".ok", D).onclick = () => done(buttons[0]); $(".cancel", D).onclick = () => done(buttons[buttons.length - 1]); $(".dx", D).onclick = () => done(null);
    $(".ok", D).focus();
    D.onkeydown = (e) => { if (e.key === "Escape") done(null); };
  });
}

// Tools > Options
const OPT_PAGES = [
  ["Environment", [["general", "General"], ["fonts", "Fonts and Colors"]]],
  ["Text Editor", [["editor", "General"], ["tabs", "Tabs"], ["intellisense", "IntelliSense"]]],
  ["Assembly (MASM)", [["formatting", "Formatting"], ["analysis", "Code Analysis"]]],
  ["Projects and Solutions", [["build", "Build and Run"]]],
  ["Debugging", [["debugging", "General"]]],
];
function optionsDlg(page) {
  const draft = structuredClone(SET);
  const D = openDialog("Options", `<div class="opts"><div class="otree"></div><div class="opage"></div></div>`, { wide: true });
  const tree = $(".otree", D), pg = $(".opage", D);
  let preview = null;
  const sel = (v, opts) => `<select data-k="${v}">${opts.map(([a, b]) => `<option value="${a}">${esc(b)}</option>`).join("")}</select>`;
  const row = (label, ctl) => `<div class="row"><label>${esc(label)}</label>${ctl}</div>`;
  const chk = (k, label) => `<label class="chk"><input type="checkbox" data-k="${k}"> ${esc(label)}</label>`;
  const num = (k, min, max, step) => `<input type="number" data-k="${k}" min="${min}" max="${max}" step="${step || 1}">`;
  const SAMPLE = "; preview\nINCLUDE Irvine32.inc\n.data\ncount   DWORD   10\nmsg     BYTE    \"Sum = \", 0\n.code\nmain PROC\n        xor     eax, eax                ; EAX = 0\n        mov     ecx, count\nL1:     add     eax, ecx\n        loop    L1\n        mov     edx, OFFSET msg\n        call    WriteString\n        exit\nmain ENDP\nEND main";
  const PAGES = {
    general: () => `<h4>Environment > General</h4>` + row("Color theme", sel("theme", [["dark", "Dark"], ["light", "Light"], ["blue", "Blue"], ["hc", "High Contrast"]])) +
      row("Menu and window font size", num("uiFontSize", 10, 16)) + chk("restoreTabs", "Reopen documents from the last session on startup") +
      chk("debugWindowsAlways", "Always show the debugger tool window tabs (Autos, Registers, Memory, Stack, Call Stack)"),
    fonts: () => `<h4>Environment > Fonts and Colors</h4>` +
      row("Font", sel("fontFamily", FONTS.map((f) => [f, f + (f === "Cascadia Mono" ? " (default)" : "")]))) + row("Size", num("fontSize", 8, 40)) +
      row("Line height (0 = automatic)", num("lineHeight", 0, 60)) + row("Weight", sel("fontWeight", [["300", "Light"], ["normal", "Normal"], ["500", "Medium"], ["bold", "Bold"]])) +
      chk("ligatures", "Enable font ligatures (Cascadia Code, JetBrains Mono, Fira Code)") + row("Console font size", num("consoleFontSize", 8, 30)) +
      `<div class="hint">Cascadia Mono is the default font of Visual Studio 2022. Fonts that are not installed fall back to Menlo.</div><div class="preview"></div>`,
    editor: () => `<h4>Text Editor > General</h4>` + row("Word wrap", sel("wordWrap", [["off", "Off"], ["on", "On"], ["bounded", "At window edge"]])) +
      row("Line numbers", sel("lineNumbers", [["on", "On"], ["off", "Off"], ["relative", "Relative"]])) +
      row("Highlight current line", sel("highlightLine", [["all", "Line and gutter"], ["line", "Line"], ["gutter", "Gutter"], ["none", "None"]])) +
      row("Show white space", sel("renderWhitespace", [["none", "None"], ["boundary", "Boundary"], ["selection", "In selection"], ["all", "All"]])) +
      row("Cursor style", sel("cursorStyle", [["line", "Line"], ["block", "Block"], ["underline", "Underline"]])) +
      row("Cursor blinking", sel("cursorBlinking", [["blink", "Blink"], ["smooth", "Smooth"], ["phase", "Phase"], ["solid", "Solid"]])) +
      chk("minimap", "Show minimap (map mode scroll bar)") + chk("stickyScroll", "Sticky scroll: keep the current PROC header at the top") + chk("folding", "Enable outlining (collapse PROC, MACRO, .IF)") +
      chk("bracketPairs", "Colorize matching brackets") + chk("guides", "Show indentation guides") + chk("smoothScrolling", "Smooth scrolling") + chk("mouseWheelZoom", "Zoom with Ctrl + mouse wheel"),
    tabs: () => `<h4>Text Editor > Tabs</h4>` + row("Tab size", num("tabSize", 1, 16)) +
      row("Indenting", sel("insertSpaces", [["false", "Keep tabs"], ["true", "Insert spaces"]])) + `<div class="hint">MASM programs traditionally use a tab size of 8.</div>`,
    intellisense: () => `<h4>Text Editor > IntelliSense</h4>` + chk("quickSuggestions", "Show completion list as you type (instructions, registers, your labels and variables)") +
      chk("snippetsFirst", "Show snippets (proc, loop, ifelse, print...) at the top of the list") + chk("paramHints", "Show operand hints (MOV dest, src)") +
      chk("hoverDocs", "Show instruction help on hover") + chk("hoverNumbers", "Show number conversions on hover (decimal, hex, binary, ASCII)"),
    formatting: () => `<h4>Assembly > Formatting</h4><div class="hint">Format Document (Shift+Alt+F) lines up labels, instructions, operands and comments in columns.</div>` +
      row("Instruction column", num("fmt.opCol", 2, 40)) + row("Operand column", num("fmt.argCol", 4, 60)) + row("Comment column", num("fmt.commentCol", 8, 120)) +
      row("Instruction and register case", sel("fmt.keywordCase", [["lower", "lowercase (mov eax, ebx)"], ["upper", "UPPERCASE (MOV EAX, EBX)"], ["preserve", "Keep as written"]])) +
      chk("fmt.alignData", "Align variable declarations in .data (name, type, value)") + chk("fmt.commaSpace", "Put a space after commas") + chk("fmt.useTabs", "Align with tabs instead of spaces") +
      chk("formatOnSave", "Format the document when saving") + chk("formatOnPaste", "Format pasted code") + `<div class="preview"></div>`,
    analysis: () => `<h4>Assembly > Code Analysis</h4>` +
      chk("liveCheck", "Live check: assemble the file in the background while typing (real MASM errors)") + row("Delay after typing (ms)", num("liveDelay", 200, 5000, 100)) +
      chk("analysis", "Instant code analysis in the editor") + chk("showSuggestions", "Show suggestions (blue dots) in addition to errors and warnings") +
      `<h4 style="margin-top:14px">Rules</h4>` + Object.entries(RULES).map(([k, v]) => chk("rules." + k, v)).join(""),
    build: () => `<h4>Projects and Solutions > Build and Run</h4>` + chk("saveBeforeBuild", "Save all modified documents before building") +
      chk("showErrorsOnFail", "Show the Error List if the build fails") + row("Default platform", sel("defaultPlatform", [["auto", "Auto (detect from code)"], ["x86", "x86"], ["x64", "x64"], ["dos", "DOS (16-bit)"]])) +
      row("Auto save", sel("autoSave", [["off", "Off"], ["delay", "After a delay"]])) + row("Auto save delay (ms)", num("autoSaveDelay", 300, 10000, 100)),
    debugging: () => `<h4>Debugging > General</h4>` + chk("hexDisplay", "Hexadecimal display of values (registers, variables)") + chk("highlightChanged", "Show changed values in red") +
      chk("openRegistersOnBreak", "Show the Autos window when debugging starts") +
      `<div class="hint">F5 runs to the first breakpoint (or stops on the first line if there are none). F10 and F11 start on the first line of main.</div>`,
  };
  const get = (k) => k.split(".").reduce((o, p) => o[p], draft);
  const set = (k, v) => { const ps = k.split("."); const last = ps.pop(); ps.reduce((o, p) => o[p], draft)[last] = v; };
  const show = (id) => {
    $$(".oi", tree).forEach((x) => x.classList.toggle("sel", x.dataset.p === id));
    if (preview) { preview.getModel().dispose(); preview.dispose(); preview = null; }
    pg.innerHTML = PAGES[id]();
    $$("[data-k]", pg).forEach((el) => {
      const k = el.dataset.k, v = get(k);
      if (el.type === "checkbox") el.checked = !!v; else el.value = String(v);
      el.oninput = el.onchange = () => {
        let nv = el.type === "checkbox" ? el.checked : el.type === "number" ? +el.value : el.value;
        if (k === "insertSpaces") nv = el.value === "true";
        set(k, nv); updPreview();
      };
    });
    const pv = $(".preview", pg);
    if (pv) {
      const raw = id === "formatting" ? "INCLUDE Irvine32.inc\n.data\ncount dword 10\nmsg byte \"Sum = \",0\n.code\nmain proc\n XOR EAX,EAX ;EAX = 0\nmov ecx,count\nL1: add eax,ecx\n  loop L1\nexit\nmain endp\nEND main" : SAMPLE;
      preview = monaco.editor.create(pv, { value: raw, language: "masm", readOnly: true, minimap: { enabled: false }, lineNumbers: "on", scrollBeyondLastLine: false, automaticLayout: true, glyphMargin: false, renderLineHighlight: "none", folding: false });
      preview._raw = raw; preview._fmt = id === "formatting";
      updPreview();
    }
  };
  const updPreview = () => {
    if (!preview) return;
    const th = { dark: "asmlab-dark", light: "asmlab-light", blue: "asmlab-blue", hc: "asmlab-hc" }[draft.theme];
    preview.updateOptions({ fontFamily: `"${draft.fontFamily}", Menlo, monospace`, fontSize: +draft.fontSize, lineHeight: +draft.lineHeight || 0, fontWeight: draft.fontWeight,
      fontLigatures: draft.ligatures && LIGATURE_FONTS.includes(draft.fontFamily), theme: th });
    document.fonts.load(`14px "${draft.fontFamily}"`).then(() => monaco.editor.remeasureFonts());
    if (preview._fmt) preview.setValue("; before:\n" + preview._raw.split("\n").slice(5, 10).join("\n") + "\n\n; after Format Document:\n" + formatMasm(preview._raw, Object.assign({ tabSize: draft.tabSize }, draft.fmt)));
    monaco.editor.setTheme(th);
  };
  OPT_PAGES.forEach(([g, items]) => {
    tree.insertAdjacentHTML("beforeend", `<div class="og">▾ ${esc(g)}</div>`);
    items.forEach(([id, label]) => { const d = document.createElement("div"); d.className = "oi"; d.dataset.p = id; d.textContent = label; d.onclick = () => show(id); tree.appendChild(d); });
  });
  show(page && PAGES[page] ? page : "general");
  const cleanup = () => { if (preview) { preview.getModel().dispose(); preview.dispose(); preview = null; } };
  $(".ok", D).onclick = () => { cleanup(); Object.assign(SET, draft); applySettings(); closeDialog(); renderErrors(); };
  $(".cancel", D).onclick = $(".dx", D).onclick = () => { cleanup(); closeDialog(); monaco.editor.setTheme(editorOptions().theme); };
  D.onkeydown = (e) => { if (e.key === "Escape") $(".cancel", D).onclick(); };
}

function converterDlg(fromCursor) {
  let init = "";
  if (fromCursor && editor && editor.getModel()) { const w = editor.getModel().getWordAtPosition(editor.getPosition()); if (w && parseNumber(w.word) !== null) init = String(parseNumber(w.word)); }
  const D = openDialog("Number Converter", `<div class="conv">
    <label>Decimal</label><input data-b="dec" spellcheck="false"><label>Hexadecimal</label><input data-b="hex" spellcheck="false">
    <label>Binary</label><input data-b="bin" spellcheck="false"><label>Octal</label><input data-b="oct" spellcheck="false">
    <label>Character</label><input data-b="chr" spellcheck="false" maxlength="4">
    <label>Size</label><select id="cvBits"><option value="8">BYTE (8-bit)</option><option value="16">WORD (16-bit)</option><option value="32" selected>DWORD (32-bit)</option></select>
    <label>Signed value</label><input id="cvSigned" readonly><label>MASM literal</label><input id="cvMasm" readonly></div>
    <div class="hint" style="margin-top:10px">Type in any field. Negative decimals are shown in two's complement.</div>`, { noCancel: true, ok: "Close" });
  let val = init ? +init : 0;
  const upd = (src) => {
    const bits = +$("#cvBits", D).value, mod = 2 ** bits, u = ((val % mod) + mod) % mod;
    const f = { dec: String(val), hex: u.toString(16).toUpperCase(), bin: u.toString(2).padStart(bits, "0").replace(/(.{4})(?=.)/g, "$1 "), oct: u.toString(8), chr: u > 0 && u < 0x110000 ? String.fromCodePoint(u) : "" };
    $$("[data-b]", D).forEach((i) => { if (i.dataset.b !== src) i.value = f[i.dataset.b]; });
    $("#cvSigned", D).value = u >= mod / 2 ? u - mod : u;
    $("#cvMasm", D).value = (/^[A-F]/.test(f.hex) ? "0" : "") + f.hex + "h";
  };
  $$("[data-b]", D).forEach((i) => (i.oninput = () => {
    const s = i.value.replace(/\s/g, "");
    const v = { dec: () => parseInt(s, 10), hex: () => parseInt(s.replace(/h$/i, ""), 16), bin: () => parseInt(s.replace(/b$/i, ""), 2), oct: () => parseInt(s.replace(/[oq]$/i, ""), 8), chr: () => (i.value ? i.value.codePointAt(0) : 0) }[i.dataset.b]();
    if (!isNaN(v)) { val = v; upd(i.dataset.b); }
  }));
  $("#cvBits", D).onchange = () => upd();
  upd(); $("[data-b=dec]", D).focus(); $("[data-b=dec]", D).select();
  $(".ok", D).onclick = $(".dx", D).onclick = closeDialog;
  D.onkeydown = (e) => { if (e.key === "Escape") closeDialog(); };
}
function asciiDlg() {
  let h = `<table class="asciitab"><tr>${[0, 1, 2, 3].map(() => `<td class="h">Dec</td><td class="h">Hex</td><td class="h">Chr</td>`).join("")}</tr>`;
  const name = (c) => (c < 32 ? ["NUL", "SOH", "STX", "ETX", "EOT", "ENQ", "ACK", "BEL", "BS", "TAB", "LF", "VT", "FF", "CR", "SO", "SI", "DLE", "DC1", "DC2", "DC3", "DC4", "NAK", "SYN", "ETB", "CAN", "EM", "SUB", "ESC", "FS", "GS", "RS", "US"][c] : c === 32 ? "SP" : c === 127 ? "DEL" : String.fromCharCode(c));
  for (let r = 0; r < 32; r++) h += `<tr>${[0, 1, 2, 3].map((q) => { const c = q * 32 + r; return `<td>${c}</td><td>${c.toString(16).toUpperCase().padStart(2, "0")}h</td><td>${esc(name(c))}</td>`; }).join("")}</tr>`;
  const D = openDialog("ASCII Table", h + "</table>", { noCancel: true, ok: "Close", wide: true });
  $(".ok", D).onclick = $(".dx", D).onclick = closeDialog;
  D.onkeydown = (e) => { if (e.key === "Escape") closeDialog(); };
}
function errorCodesDlg() {
  const rows = Object.entries(MASM_ERRORS).map(([k, v]) => `<tr><td class="mono">${k}</td><td>${esc(v[0])}</td><td class="wrap">${esc(v[1])}</td></tr>`).join("");
  const D = openDialog("MASM Error Codes", `<input id="ecq" placeholder="Search codes" style="width:100%;margin-bottom:8px"><table class="grid" id="ect"><thead><tr><th>Code</th><th>Message</th><th>How to fix</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="hint" style="margin-top:8px">A = MASM assembler, LNK / L = linker, AL = AsmLab code analysis.</div>`, { noCancel: true, ok: "Close", wide: true });
  $("#ecq", D).oninput = (e) => $$("#ect tbody tr", D).forEach((r) => (r.style.display = r.textContent.toLowerCase().includes(e.target.value.toLowerCase()) ? "" : "none"));
  $(".ok", D).onclick = $(".dx", D).onclick = closeDialog;
  D.onkeydown = (e) => { if (e.key === "Escape") closeDialog(); };
}

// ------------------------------------------------------------------ events
function wireUi() {
  $$("[data-cmd]").forEach((b) => b.addEventListener("click", () => run(b.dataset.cmd)));
  $$(".menu").forEach((m) => m.addEventListener("mousedown", (e) => {
    e.stopPropagation();
    const open = m.classList.contains("open"); hidePop();
    if (open) return;
    m.classList.add("open");
    const r = m.getBoundingClientRect();
    popup(r.left, r.bottom, MENUS[m.dataset.menu]());
  }));
  $$(".menu").forEach((m) => m.addEventListener("mouseenter", () => { if ($(".menu.open") && !m.classList.contains("open")) m.dispatchEvent(new MouseEvent("mousedown")); }));
  document.addEventListener("mousedown", (e) => { if (!e.target.closest(".pop")) hidePop(); });
  $$(".btab").forEach((b) => b.addEventListener("click", () => showPanel(b.dataset.panel)));
  $$(".stab").forEach((b) => b.addEventListener("click", () => showSide(b.dataset.side)));
  $("#outSrc").onchange = () => { $("#outputText").textContent = S.out[$("#outSrc").value]; };
  $("#hexMode").onchange = () => { SET.hexDisplay = $("#hexMode").checked; saveSettings(); S.lastDbg && renderDebug(S.lastDbg); };
  $("#platform").onchange = () => setPlatform($("#platform").value);
  $("#navProc").onchange = () => { const l = +$("#navProc").value; if (l) goLine(l); };
  $("#treeFilter").oninput = renderTree;
  ["errScope", "errSource"].forEach((id) => ($("#" + id).onchange = renderErrors));
  $("#errSearch").oninput = renderErrors;
  $$(".fbtn").forEach((b) => (b.onclick = () => { S.filters[b.dataset.sev] = !S.filters[b.dataset.sev]; b.classList.toggle("on", S.filters[b.dataset.sev]); renderErrors(); }));
  $$("#errTable th[data-sort]").forEach((th) => (th.onclick = () => { const k = th.dataset.sort; S.errSort = { key: k, dir: S.errSort.key === k ? -S.errSort.dir : 1 }; renderErrors(); }));
  $("#stIssues").onclick = () => showPanel("errors");
  ["memAddr", "memCols", "memUnit"].forEach((id) => ($("#" + id).oninput = renderMemory));
  $("#searchbox").addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.target.value = ""; editor && editor.focus(); }
    if (e.key !== "Enter") return;
    const q = e.target.value.trim().toLowerCase(); if (!q) return;
    const hit = allFiles().find((p) => base(p).toLowerCase().includes(q));
    if (hit) { openFile(hit); return; }
    const all = Object.values(MENUS).flatMap((f) => f()).filter((x) => x[0] !== "-" && typeof x[1] === "string");
    const m = all.find((x) => x[0].toLowerCase().includes(q));
    if (m) run(m[1]); else if (DOC[q] || IRV_DOC[q]) { showSide("reference"); $("#refFilter").value = q; $("#refFilter").oninput(); }
  });
  $("#console").addEventListener("keydown", (e) => {
    if (S.mode !== "running") return;
    let t = null;
    if (e.key === "Enter") t = "\r"; else if (e.key === "Backspace") t = "\b"; else if (e.key === "Tab") t = "\t";
    else if (e.key === "Escape") t = "\x1b"; else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey) t = e.key;
    if (t !== null) { e.preventDefault(); api("/api/run/input", { text: t }); }
  });
  $("#console").addEventListener("paste", (e) => { if (S.mode === "running") api("/api/run/input", { text: e.clipboardData.getData("text") }); });
  // global shortcuts (the editor keeps its own: F12, F2, Ctrl+K chords, Ctrl+. ...)
  window.addEventListener("keydown", (e) => {
    const k = e.key, mod = e.ctrlKey || e.metaKey, lk = k.length === 1 ? k.toLowerCase() : k;
    const go = (c) => { e.preventDefault(); e.stopPropagation(); hidePop(); run(c); };
    if (!$("#dialog").classList.contains("hidden")) return;
    if (k === "F5" && e.shiftKey && mod) return go("debugRestart");
    if (k === "F5" && e.shiftKey) return go("debugStop");
    if (k === "F5" && mod) return go("runNoDebug");
    if (k === "F5") return go("debugContinue");
    if (k === "F10" && mod) return go("runToCursor");
    if (k === "F10") return go("stepOver");
    if (k === "F11" && e.shiftKey) return go("stepOut");
    if (k === "F11" && e.altKey) return go("analyzeNow");
    if (k === "F11") return go("stepInto");
    if (k === "F9" && mod && e.shiftKey) return go("deleteAllBps");
    if (k === "F9" && mod) return go("enableBp");
    if (k === "F9") return go("toggleBp");
    if (k === "F7" && mod && e.altKey) return go("rebuild");
    if (k === "F7" && mod) return go("checkNow");
    if (mod && e.shiftKey && lk === "b") return go("build");
    if (mod && e.shiftKey && lk === "s") return go("saveAll");
    if (mod && e.shiftKey && lk === "o" && !editor.hasTextFocus()) return go("gotoSymbol");
    if (mod && !e.shiftKey && lk === "s") return go("save");
    if (mod && !e.shiftKey && lk === "n") return go("newFile");
    if (mod && !e.shiftKey && lk === "o") return go("openFileDlg");
    if (mod && !e.shiftKey && lk === "w") return go("closeTab");
    if (mod && (lk === "=" || lk === "+")) return go("zoomIn");
    if (mod && lk === "-") return go("zoomOut");
    if (mod && lk === "0") return go("zoomReset");
    if (mod && lk === "q") { e.preventDefault(); $("#searchbox").focus(); $("#searchbox").select(); }
    if (e.altKey && e.shiftKey && k === "Enter") return go("fullScreen");
    if (e.altKey && (lk === "z" || e.code === "KeyZ") && !mod) return go("toggleWrap");
    if (mod && e.altKey && e.code === "KeyL") return go(() => cmd.side("explorer"));
    if (mod && e.altKey && e.code === "KeyB") return go("view:breakpoints");
    if (mod && e.altKey && e.code === "KeyG") return go("view:registers");
    if (mod && e.altKey && e.code === "KeyM") return go("view:memory");
    if (mod && e.altKey && e.code === "KeyC") return go("view:callstack");
    if (mod && e.altKey && e.code === "KeyO") return go("view:output");
  }, true);
  window.addEventListener("beforeunload", (e) => { if (S.tabs.some((t) => t.dirty)) { e.preventDefault(); e.returnValue = ""; } });
  $$(".splitter").forEach((sp) => sp.addEventListener("mousedown", (e) => {
    e.preventDefault();
    const tgt = $("#" + sp.dataset.target), v = sp.classList.contains("v");
    const start = v ? e.clientX : e.clientY, size = v ? tgt.offsetWidth : tgt.offsetHeight;
    const mv = (ev) => { const d = (v ? ev.clientX : ev.clientY) - start; tgt.style[v ? "width" : "height"] = Math.max(60, size - d) + "px"; };
    const up = () => { removeEventListener("mousemove", mv); removeEventListener("mouseup", up); };
    addEventListener("mousemove", mv); addEventListener("mouseup", up);
  }));
}
