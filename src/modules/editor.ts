import JSZip from 'jszip';
import { EditorState, type Extension } from '@codemirror/state';
import {
  EditorView,
  crosshairCursor,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from '@codemirror/view';
import {
  HighlightStyle,
  StreamLanguage,
  bracketMatching,
  foldGutter,
  foldKeymap,
  foldService,
  indentOnInput,
  syntaxHighlighting,
} from '@codemirror/language';
import { stex } from '@codemirror/legacy-modes/mode/stex';
import { tags as t } from '@lezer/highlight';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentMore,
  indentWithTab,
} from '@codemirror/commands';
import {
  highlightSelectionMatches,
  openSearchPanel,
  searchKeymap,
} from '@codemirror/search';
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete';

import type { LatexCommand, PreviewMode, ProjectFile } from '../types';
import { DEFAULT_EDITOR_TEMPLATE, getActiveFile, saveProjectState, state } from '../state';
import { downloadTex, escapeAttr, escapeHtml, escapeJsAttr, fileToBase64, getExTestSty } from '../utils';
import {
  LatexCompileError,
  buildFullMathPreamble,
  checkLocalBridge,
  collectReferencedProjectFiles,
  getSavedCompileBackend,
  getSavedTexCompiler,
  normalizeRelPath,
  runLatexCompile,
  saveCompileBackend,
  saveTexCompiler,
  type CompileBackend,
  type TexCompiler,
} from './latexCompiler';
import { renderLivePreviewNow, syncPreviewToLine } from './latexPreview';
import { lintLatexDocument } from './texLinter';
import { showCompactStatus, switchTab } from './ui';

export const LATEX_COMMANDS: LatexCommand[] = [
  { cmd: '\\begin{ex}', insert: '\\begin{ex}\n\t\n\\end{ex}', desc: 'Câu hỏi ex_test' },
  { cmd: '\\begin{bt}', insert: '\\begin{bt}\n\t\n\\end{bt}', desc: 'Bài tập tự luận' },
  { cmd: '\\begin{vd}', insert: '\\begin{vd}\n\t\n\\end{vd}', desc: 'Ví dụ minh họa' },
  { cmd: '\\choice', insert: '\\choice\n{\\True }\n{}\n{}\n{}', desc: '4 đáp án ABCD' },
  { cmd: '\\choiceTF', insert: '\\choiceTF\n{\\True }\n{}\n{}\n{}', desc: 'Đúng / Sai' },
  { cmd: '\\shortans', insert: '\\shortans{}', desc: 'Trả lời ngắn' },
  { cmd: '\\loigiai', insert: '\\loigiai{\n\t\n}', desc: 'Lời giải chi tiết' },
  { cmd: '\\True', insert: '\\True ', desc: 'Đánh dấu đáp án đúng' },
  { cmd: '\\frac', insert: '\\frac{}{}', desc: 'Phân số' },
  { cmd: '\\dfrac', insert: '\\dfrac{}{}', desc: 'Phân số lớn' },
  { cmd: '\\sqrt', insert: '\\sqrt{}', desc: 'Căn bậc hai' },
  { cmd: '\\heva', insert: '\\heva{\n\t& \\\\\n\t& \n}', desc: 'Hệ phương trình' },
  { cmd: '\\hoac', insert: '\\hoac{\n\t& \\\\\n\t& \n}', desc: 'Tuyển / hoặc' },
  { cmd: '\\int', insert: '\\int\\limits_{}^{}', desc: 'Tích phân' },
  { cmd: '\\lim', insert: '\\lim\\limits_{x \\to }', desc: 'Giới hạn' },
  { cmd: '\\sum', insert: '\\sum\\limits_{i=1}^{n}', desc: 'Tổng sigma' },
  { cmd: '\\overrightarrow', insert: '\\overrightarrow{}', desc: 'Vectơ' },
  { cmd: '\\mathbb{R}', insert: '\\mathbb{R}', desc: 'Tập số thực R' },
  { cmd: '\\mathrm{e}', insert: '\\mathrm{e}', desc: 'Số Euler e' },
  { cmd: '\\infty', insert: '\\infty', desc: 'Vô cực' },
  { cmd: '\\Leftrightarrow', insert: '\\Leftrightarrow', desc: 'Tương đương' },
  { cmd: '\\Rightarrow', insert: '\\Rightarrow', desc: 'Suy ra' },
  { cmd: '\\in', insert: '\\in', desc: 'Thuộc' },
  { cmd: '\\forall', insert: '\\forall', desc: 'Với mọi' },
  { cmd: '\\exists', insert: '\\exists', desc: 'Tồn tại' },
  { cmd: '\\input', insert: '\\input{}', desc: 'Chèn file nguồn .tex' },
  { cmd: '\\usepackage', insert: '\\usepackage{}', desc: 'Khai báo gói lệnh' },
  { cmd: '\\begin{tikzpicture}', insert: '\\begin{tikzpicture}\n\t\n\\end{tikzpicture}', desc: 'Hình vẽ TikZ' },
  { cmd: '\\begin{center}', insert: '\\begin{center}\n\t\n\\end{center}', desc: 'Căn giữa' },
  { cmd: '\\section*', insert: '\\section*{}', desc: 'Tiêu đề mục' },
  { cmd: '\\subsection*', insert: '\\subsection*{}', desc: 'Tiêu đề mục con' },
];

// ===== CodeMirror 6 Theme & Syntax Highlight (DangMath Slate-900) =====
const dangMathTheme = EditorView.theme(
  {
    '&': {
      color: '#e2e8f0',
      backgroundColor: '#0f172a',
      height: '100%',
    },
    '.cm-content': {
      caretColor: '#f8fafc',
      padding: '10px 0',
    },
    '.cm-cursor, .cm-dropCursor': {
      borderLeftColor: '#f8fafc',
      borderLeftWidth: '2px',
    },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
      backgroundColor: 'rgba(99, 102, 241, 0.35)',
    },
    '.cm-activeLine': {
      backgroundColor: 'rgba(30, 41, 59, 0.65)',
    },
    '.cm-activeLineGutter': {
      backgroundColor: '#1e293b',
      color: '#cbd5e1',
    },
    '.cm-gutters': {
      backgroundColor: '#0b1220',
      color: '#64748b',
      borderRight: '1px solid #1e293b',
      minWidth: '46px',
    },
    '.cm-lineNumbers .cm-gutterElement': {
      padding: '0 8px 0 6px',
    },
    '.cm-foldGutter .cm-gutterElement': {
      padding: '0 4px',
      color: '#64748b',
      cursor: 'pointer',
    },
    '.cm-foldGutter .cm-gutterElement:hover': {
      color: '#e2e8f0',
    },
    '.cm-foldPlaceholder': {
      backgroundColor: '#1e293b',
      border: '1px solid #475569',
      color: '#a5b4fc',
      borderRadius: '4px',
      padding: '0 6px',
    },
    '.cm-matchingBracket': {
      backgroundColor: 'rgba(251, 191, 36, 0.25)',
      color: '#fde68a',
      outline: '1px solid rgba(251, 191, 36, 0.5)',
    },
    '.cm-selectionMatch': {
      backgroundColor: 'rgba(56, 189, 248, 0.2)',
    },
    '.cm-searchMatch': {
      backgroundColor: 'rgba(251, 191, 36, 0.32)',
      outline: '1px solid rgba(251, 191, 36, 0.65)',
    },
    '.cm-searchMatch.cm-searchMatch-selected': {
      backgroundColor: 'rgba(249, 115, 22, 0.45)',
    },
  },
  { dark: true }
);

const dangMathHighlight = HighlightStyle.define([
  { tag: t.comment, color: '#64748b', fontStyle: 'italic' },
  { tag: [t.keyword, t.tagName, t.macroName], color: '#c084fc' },
  { tag: [t.string, t.number, t.variableName, t.atom], color: '#38bdf8' },
  { tag: [t.bracket, t.squareBracket, t.brace, t.punctuation], color: '#fbbf24' },
  { tag: t.operator, color: '#f472b6' },
  { tag: t.meta, color: '#34d399' },
  { tag: t.invalid, color: '#fb7185' },
]);

/**
 * Custom LaTeX code folding for `\begin{env}...\end{env}`.
 */
const latexFoldService = foldService.of((stateDoc, lineStart) => {
  const line = stateDoc.doc.lineAt(lineStart);
  const beginMatch = line.text.match(/\\begin\{([^}]+)\}/);
  if (!beginMatch) return null;

  const env = beginMatch[1];
  let depth = 1;
  const openRe = new RegExp(`\\\\begin\\{${env.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\}`, 'g');
  const closeRe = new RegExp(`\\\\end\\{${env.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\}`, 'g');

  const maxLines = Math.min(stateDoc.doc.lines, line.number + 600);
  for (let n = line.number + 1; n <= maxLines; n++) {
    const ln = stateDoc.doc.line(n);
    const stripped = ln.text.replace(/(^|[^\\])%.*$/, '$1');
    const opens = (stripped.match(openRe) || []).length;
    const closes = (stripped.match(closeRe) || []).length;
    depth += opens - closes;
    if (depth <= 0) {
      if (n <= line.number + 1) return null;
      return { from: line.to, to: ln.from - 1 };
    }
  }
  return null;
});

/**
 * Smart LaTeX autocomplete: supports `ex_test` commands AND live project files inside `\input{...}`.
 */
function latexCompletionSource(context: CompletionContext): CompletionResult | null {
  // 1. Inside \input{...} / \include{...} / \subfile{...} -> suggest project files
  const inputMatch = context.matchBefore(/\\(?:input|include|subfile)\{[^}]*/);
  if (inputMatch) {
    const bracePos = inputMatch.text.indexOf('{');
    const from = inputMatch.from + bracePos + 1;
    const options = state.projectFiles
      .filter((f) => !f.isBinary && /\.(tex|sty|cls)$/i.test(f.path))
      .map((f) => ({
        label: f.path.replace(/\.tex$/i, ''),
        detail: f.path,
        type: 'file',
      }));
    if (!options.length) return null;
    return { from, options, filter: true };
  }

  // 2. LaTeX command starting with backslash
  const cmdMatch = context.matchBefore(/\\[a-zA-Z*]*/);
  if (!cmdMatch || (cmdMatch.from === cmdMatch.to && !context.explicit)) return null;

  return {
    from: cmdMatch.from,
    options: LATEX_COMMANDS.map((item) => ({
      label: item.cmd,
      apply: item.insert,
      detail: item.desc,
      type: 'keyword',
    })),
  };
}

// ===== Editor Runtime State =====
let editorView: EditorView | null = null;
const docStateCache = new Map<string, EditorState>();
let suppressEditorChange = false;
let previewMode: PreviewMode = 'live';
let liveTimer: number | null = null;
let autoPdfTimer: number | null = null;
let lastEditorPdfUrl: string | null = null;
const collapsedProjectFolders = new Set<string>();

function createExtensions(): Extension[] {
  return [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    foldGutter(),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    indentOnInput(),
    syntaxHighlighting(dangMathHighlight, { fallback: true }),
    bracketMatching(),
    closeBrackets(),
    autocompletion({ override: [latexCompletionSource], activateOnTyping: true }),
    rectangularSelection(),
    crosshairCursor(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    StreamLanguage.define(stex),
    latexFoldService,
    dangMathTheme,
    EditorView.lineWrapping,
    keymap.of([
      {
        key: 'F5',
        run: () => {
          void compileEditorLatex(false);
          return true;
        },
      },
      {
        key: 'Mod-Enter',
        run: () => {
          void compileEditorLatex(false);
          return true;
        },
      },
      {
        key: 'Mod-/',
        run: () => {
          toggleEditorComment();
          return true;
        },
      },
      {
        key: 'Mod-t',
        run: () => {
          toggleEditorComment();
          return true;
        },
      },
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...searchKeymap,
      ...historyKeymap,
      ...foldKeymap,
      ...completionKeymap,
      indentWithTab,
    ]),
    EditorView.updateListener.of((update) => {
      if (suppressEditorChange) return;
      if (update.docChanged) {
        const f = getActiveFile();
        if (f && !f.isBinary) {
          f.content = update.state.doc.toString();
          saveProjectState(); // debounced 500ms to IndexedDB
        }
        scheduleLivePreview();
        scheduleAutoPdf();
      }
      if (update.selectionSet || update.docChanged) {
        updateCursorInfo();
      }
    }),
    EditorView.domEventHandlers({
      mousedown: (e, view) => {
        if (!(e.ctrlKey || e.metaKey)) return false;
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
        if (pos === null) return false;
        const line = view.state.doc.lineAt(pos);
        const col = pos - line.from;
        const cmdRe = /\\(?:input|include|subfile|Import|subimport)\s*\{([^}]+)\}/g;
        let m: RegExpExecArray | null;
        while ((m = cmdRe.exec(line.text)) !== null) {
          if (col >= m.index && col <= m.index + m[0].length) {
            const ref = m[1].trim();
            const target = resolveProjectFileRef(ref, state.activeFilePath);
            if (target) {
              e.preventDefault();
              selectProjectFile(target.path);
              showCompactStatus(`✓ Đã mở ${target.path}`);
              return true;
            }
            showCompactStatus(`⚠ Không tìm thấy file "${ref}" trong dự án`, true);
            return true;
          }
        }
        return false;
      },
    }),
  ];
}

function ensureEditorView(): EditorView | null {
  if (editorView) return editorView;
  const host = document.getElementById('cm-editor-host');
  if (!host) return null;
  editorView = new EditorView({
    state: EditorState.create({ doc: '', extensions: createExtensions() }),
    parent: host,
  });
  return editorView;
}

export function getEditorSnapshot(): { text: string; line: number } {
  if (!editorView) {
    const f = getActiveFile();
    return { text: f && !f.isBinary ? f.content : '', line: 1 };
  }
  const pos = editorView.state.selection.main.head;
  return {
    text: editorView.state.doc.toString(),
    line: editorView.state.doc.lineAt(pos).number,
  };
}

export function openEditorSearch(): void {
  const view = ensureEditorView();
  if (!view) return;
  view.focus();
  openSearchPanel(view);
}

export function setPreviewMode(mode: PreviewMode): void {
  previewMode = mode;
  const liveView = document.getElementById('editor-live-view');
  const pdfIframe = document.getElementById('editor-pdf-iframe') as HTMLIFrameElement | null;
  const pdfPlaceholder = document.getElementById('editor-pdf-placeholder');
  const btnLive = document.getElementById('btn-mode-live');
  const btnPdf = document.getElementById('btn-mode-pdf');
  if (!liveView || !pdfIframe || !pdfPlaceholder) return;

  if (mode === 'live') {
    liveView.classList.remove('hidden');
    pdfIframe.classList.add('hidden');
    pdfPlaceholder.classList.add('hidden');
    if (btnLive) btnLive.className = 'px-2 py-0.5 rounded font-semibold bg-indigo-600 text-white';
    if (btnPdf)
      btnPdf.className =
        'px-2 py-0.5 rounded font-semibold bg-slate-200 text-slate-700 hover:bg-slate-300';
    renderLivePreviewNow();
  } else {
    liveView.classList.add('hidden');
    if (pdfIframe.src && pdfIframe.src.startsWith('blob:')) {
      pdfIframe.classList.remove('hidden');
      pdfPlaceholder.classList.add('hidden');
    } else {
      pdfIframe.classList.add('hidden');
      pdfPlaceholder.classList.remove('hidden');
    }
    if (btnPdf) btnPdf.className = 'px-2 py-0.5 rounded font-semibold bg-indigo-600 text-white';
    if (btnLive)
      btnLive.className =
        'px-2 py-0.5 rounded font-semibold bg-slate-200 text-slate-700 hover:bg-slate-300';
  }
}

export function scheduleLivePreview(): void {
  if (previewMode !== 'live') return;
  if (liveTimer) window.clearTimeout(liveTimer);
  liveTimer = window.setTimeout(renderLivePreviewNow, 220);
}

function scheduleAutoPdf(): void {
  const chk = document.getElementById('chk-auto-pdf') as HTMLInputElement | null;
  if (!chk?.checked) return;
  if (autoPdfTimer) window.clearTimeout(autoPdfTimer);
  const backend = getSavedCompileBackend();
  const delayMs = backend === 'local' ? 2500 : 12000;
  autoPdfTimer = window.setTimeout(() => void compileEditorLatex(false), delayMs);
}

export function renderEditorTabs(): void {
  const bar = document.getElementById('editor-file-tabs');
  const closeAllBtn = document.getElementById('btn-close-all-tabs');
  if (!bar) return;

  state.openTabs = state.openTabs.filter((p) =>
    state.projectFiles.some((f) => f.path === p && !f.isBinary)
  );
  if (
    !state.openTabs.length &&
    state.activeFilePath &&
    state.projectFiles.some((f) => f.path === state.activeFilePath && !f.isBinary)
  ) {
    state.openTabs = [state.activeFilePath];
  }

  if (closeAllBtn) closeAllBtn.classList.toggle('hidden', state.openTabs.length < 2);

  if (!state.openTabs.length) {
    bar.innerHTML =
      '<span class="text-[11px] text-slate-500 px-2.5 flex items-center italic">Chưa mở file nào — chọn file ở cây thư mục hoặc Ctrl+Click vào \\input{}</span>';
    return;
  }

  const baseCounts: Record<string, number> = {};
  for (const p of state.openTabs) {
    const b = p.split('/').pop() || p;
    baseCounts[b] = (baseCounts[b] || 0) + 1;
  }

  bar.innerHTML = state.openTabs
    .map((path) => {
      const f = state.projectFiles.find((x) => x.path === path);
      const isActive = path === state.activeFilePath;
      const baseName = path.split('/').pop() || path;
      const dirName = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
      const iconHtml =
        f && f.isMain
          ? '<span class="text-amber-400 text-[11px] leading-none" title="File biên dịch chính">★</span>'
          : '<span class="w-1.5 h-1.5 rounded-full bg-indigo-400 shrink-0"></span>';
      const dirHtml =
        dirName && baseCounts[baseName] > 1 ? `<span class="tab-dir">${escapeHtml(dirName)}</span>` : '';
      return `
        <div onclick="selectProjectFile('${escapeJsAttr(path)}')" class="editor-file-tab ${isActive ? 'active' : ''}" title="${escapeAttr(path)}">
          ${iconHtml}
          <span class="mono">${escapeHtml(baseName)}</span>
          ${dirHtml}
          <span onclick="event.stopPropagation(); closeEditorTab('${escapeJsAttr(path)}')" class="editor-tab-close" title="Đóng tab">×</span>
        </div>`;
    })
    .join('');

  const activeEl = bar.querySelector('.editor-file-tab.active');
  if (activeEl) {
    try {
      activeEl.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
    } catch {
      // ignore
    }
  }
}

export function closeEditorTab(path: string): void {
  docStateCache.delete(path);
  state.openTabs = state.openTabs.filter((p) => p !== path);
  if (state.activeFilePath === path) {
    state.activeFilePath = state.openTabs.length ? state.openTabs[state.openTabs.length - 1] : '';
  }
  saveProjectState(true);
  renderProjectFileList();
  loadActiveFileIntoEditor();
}

export function closeAllEditorTabs(): void {
  docStateCache.clear();
  state.openTabs = [];
  state.activeFilePath = '';
  saveProjectState(true);
  renderProjectFileList();
  loadActiveFileIntoEditor();
}

export function toggleProjectFolder(folderPath: string): void {
  if (collapsedProjectFolders.has(folderPath)) collapsedProjectFolders.delete(folderPath);
  else collapsedProjectFolders.add(folderPath);
  renderProjectFileList();
}

function collectAllFolderPaths(): string[] {
  const set = new Set<string>();
  for (const f of state.projectFiles) {
    const parts = f.path.split('/').filter(Boolean);
    for (let i = 0; i < parts.length - 1; i++) {
      set.add(parts.slice(0, i + 1).join('/'));
    }
  }
  return Array.from(set);
}

export function expandAllProjectFolders(): void {
  collapsedProjectFolders.clear();
  renderProjectFileList();
}

export function collapseAllProjectFolders(): void {
  collapsedProjectFolders.clear();
  for (const fp of collectAllFolderPaths()) collapsedProjectFolders.add(fp);
  renderProjectFileList();
}

export function clearProjectFileSearch(): void {
  const inp = document.getElementById('project-file-search') as HTMLInputElement | null;
  if (inp) {
    inp.value = '';
    inp.focus();
  }
  renderProjectFileList();
}

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp)$/i;

function getFileIconHtml(f: ProjectFile, isTex: boolean): string {
  if (f.isMain) {
    return '<span class="text-amber-400 text-[11px] leading-none shrink-0" title="File biên dịch chính">★</span>';
  }
  if (IMAGE_EXT_RE.test(f.path)) {
    return '<span class="text-[11px] leading-none shrink-0" title="File hình ảnh">🖼</span>';
  }
  if (/\.pdf$/i.test(f.path)) {
    return '<span class="text-[10px] leading-none shrink-0 px-0.5 rounded bg-rose-100 text-rose-700 font-bold" title="File PDF">P</span>';
  }
  if (/\.(sty|cls|def|clo|cfg)$/i.test(f.path)) {
    return '<span class="text-[10px] leading-none shrink-0 px-0.5 rounded bg-amber-100 text-amber-800 font-bold" title="Gói định dạng">S</span>';
  }
  if (/\.bib$/i.test(f.path)) {
    return '<span class="text-[10px] leading-none shrink-0 px-0.5 rounded bg-emerald-100 text-emerald-800 font-bold" title="Tài liệu tham khảo">B</span>';
  }
  if (f.isBinary) {
    return '<span class="text-[11px] leading-none shrink-0 opacity-75">📎</span>';
  }
  if (isTex) {
    return '<span class="tree-dot-tex" title="File .tex"></span>';
  }
  return '<span class="tree-dot-other"></span>';
}

function getFileInputRef(path: string): string {
  return path.replace(/\.tex$/i, '');
}

interface TreeNode {
  name: string;
  path: string;
  folders: Record<string, TreeNode>;
  files: Array<{ f: ProjectFile; idx: number; isTex: boolean; baseName: string }>;
}

export function renderProjectFileList(): void {
  const el = document.getElementById('project-file-list');
  if (!el) return;

  const texOnly = !!(document.getElementById('chk-project-tex-only') as HTMLInputElement | null)?.checked;
  const searchInp = document.getElementById('project-file-search') as HTMLInputElement | null;
  const query = (searchInp?.value || '').trim().toLowerCase();
  const clearBtn = document.getElementById('btn-clear-file-search');
  if (clearBtn) clearBtn.classList.toggle('hidden', !query);

  const texCount = state.projectFiles.filter((f) => /\.tex$/i.test(f.path)).length;
  const cntEl = document.getElementById('project-file-count');
  if (cntEl) cntEl.textContent = `${texCount}/${state.projectFiles.length}`;

  const indexed = state.projectFiles.map((f, idx) => ({
    f,
    idx,
    isTex: /\.tex$/i.test(f.path),
  }));
  const filtered = indexed.filter((x) => {
    if (texOnly && !x.isTex) return false;
    if (query && !x.f.path.toLowerCase().includes(query)) return false;
    return true;
  });

  if (!filtered.length) {
    el.innerHTML = query
      ? `<div class="p-3 text-center text-[11px] text-slate-400">Không thấy file khớp "<b>${escapeHtml(query)}</b>".</div>`
      : '<div class="p-3 text-center text-[11px] text-slate-400">Không có file .tex nào.</div>';
    return;
  }

  const root: TreeNode = { name: '', path: '', folders: {}, files: [] };
  for (const item of filtered) {
    const parts = item.f.path.split('/').filter(Boolean);
    let node = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      const fPath = parts.slice(0, i + 1).join('/');
      if (!node.folders[seg]) {
        node.folders[seg] = { name: seg, path: fPath, folders: {}, files: [] };
      }
      node = node.folders[seg];
    }
    node.files.push({ ...item, baseName: parts[parts.length - 1] || item.f.path });
  }

  const countNodeFiles = (node: TreeNode): number => {
    let c = node.files.length;
    for (const k of Object.keys(node.folders)) c += countNodeFiles(node.folders[k]);
    return c;
  };

  const renderNode = (node: TreeNode, depth: number): string => {
    let out = '';
    const pad = depth * 11 + 5;
    const folderNames = Object.keys(node.folders).sort((a, b) => a.localeCompare(b));

    for (const fname of folderNames) {
      const sub = node.folders[fname];
      const isCollapsed = !query && collapsedProjectFolders.has(sub.path);
      const totalInSub = countNodeFiles(sub);
      const chevron = isCollapsed
        ? '<svg class="w-3 h-3 shrink-0 opacity-60" viewBox="0 0 16 16" fill="currentColor"><path d="M6 4l4 4-4 4V4z"/></svg>'
        : '<svg class="w-3 h-3 shrink-0 opacity-60" viewBox="0 0 16 16" fill="currentColor"><path d="M4 6l4 4 4-4H4z"/></svg>';
      const folderSvg = isCollapsed
        ? '<svg class="w-3.5 h-3.5 shrink-0 text-amber-500" viewBox="0 0 20 20" fill="currentColor"><path d="M2 6a2 2 0 012-2h4l2 2h6a2 2 0 012 2v6a2 2 0 01-2 2H4a2 2 0 01-2-2V6z"/></svg>'
        : '<svg class="w-3.5 h-3.5 shrink-0 text-amber-400" viewBox="0 0 20 20" fill="currentColor"><path d="M2 6a2 2 0 012-2h4l2 2h6a2 2 0 012 2v1H3.5L2 14V6z"/><path d="M2.5 10h15l-1.3 5.2A1.5 1.5 0 0114.75 16H4a1.5 1.5 0 01-1.5-1.5V10z"/></svg>';

      out += `
        <div onclick="toggleProjectFolder('${escapeJsAttr(sub.path)}')" oncontextmenu="openFolderContextMenu(event, '${escapeJsAttr(sub.path)}')" style="padding-left:${pad}px" class="tree-folder-row group" title="${escapeAttr(sub.path)} (chuột phải để thao tác)">
          <span class="flex items-center gap-1 min-w-0">
            ${chevron}
            ${folderSvg}
            <span class="truncate">${escapeHtml(sub.name)}</span>
          </span>
          <span class="flex items-center gap-0.5 shrink-0">
            <button type="button" onclick="event.stopPropagation();createNewProjectFile('${escapeJsAttr(sub.path)}')" class="opacity-0 group-hover:opacity-100 text-[11px] font-bold text-indigo-600 hover:bg-indigo-100 rounded px-1 leading-tight" title="Tạo file mới trong thư mục ${escapeAttr(sub.path)}">+</button>
            <button type="button" onclick="event.stopPropagation();openFolderContextMenu(event, '${escapeJsAttr(sub.path)}')" class="opacity-0 group-hover:opacity-100 text-[11px] text-slate-500 hover:bg-slate-200 rounded px-1 leading-tight" title="Thao tác thư mục">⋯</button>
            <span class="text-[9.5px] opacity-50 mono group-hover:hidden">${totalInSub}</span>
          </span>
        </div>`;
      if (!isCollapsed) {
        out += `<div class="tree-children" style="--guide-x:${pad + 5}px">${renderNode(sub, depth + 1)}</div>`;
      }
    }

    const sortedFiles = [...node.files].sort((a, b) => {
      if (a.f.isMain !== b.f.isMain) return a.f.isMain ? -1 : 1;
      if (a.isTex !== b.isTex) return a.isTex ? -1 : 1;
      return a.baseName.localeCompare(b.baseName);
    });

    for (const { f, idx, isTex, baseName } of sortedFiles) {
      const isActive = f.path === state.activeFilePath;
      const cls = ['tree-file-row group', isTex ? 'is-tex' : '', f.isMain ? 'is-main' : '', isActive ? 'is-active' : '']
        .filter(Boolean)
        .join(' ');
      const iconHtml = getFileIconHtml(f, isTex);

      out += `
        <div onclick="selectProjectFile('${escapeJsAttr(f.path)}')" oncontextmenu="openFileContextMenu(event, ${idx})" style="padding-left:${pad + 9}px" class="${cls}" title="${escapeAttr(f.path)} (chuột phải để đổi tên, nhân bản, chèn \\input)">
          <span class="flex items-center gap-1.5 min-w-0">
            ${iconHtml}
            <span class="truncate mono text-[11.5px]">${escapeHtml(baseName)}</span>
          </span>
          <span class="flex items-center gap-0.5 shrink-0">
            ${!f.isBinary && !f.isMain && isTex ? `<button type="button" onclick="event.stopPropagation();insertInputRef('${escapeJsAttr(f.path)}')" class="opacity-0 group-hover:opacity-100 text-[10px] text-indigo-600 hover:bg-indigo-100 rounded px-1" title="Chèn \\input{${escapeAttr(getFileInputRef(f.path))}} tại con trỏ">↗</button>` : ''}
            <button type="button" onclick="event.stopPropagation();openFileContextMenu(event, ${idx})" class="opacity-0 group-hover:opacity-100 text-[11px] text-slate-500 hover:bg-slate-200 rounded px-1 leading-tight" title="Thêm thao tác">⋯</button>
          </span>
        </div>`;
    }
    return out;
  };

  el.innerHTML = renderNode(root, 0);
}

let previewedImagePath = '';

export function closeProjectImageModal(): void {
  document.getElementById('project-image-modal')?.classList.add('hidden');
  previewedImagePath = '';
}

function getImageMime(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  return 'image/jpeg';
}

export function openProjectImagePreview(path: string): void {
  const f = state.projectFiles.find((x) => x.path === path);
  if (!f || !f.isBinary) return;
  previewedImagePath = f.path;
  const modal = document.getElementById('project-image-modal');
  const title = document.getElementById('project-image-title');
  const img = document.getElementById('project-image-img') as HTMLImageElement | null;
  const snippet = document.getElementById('project-image-snippet');
  if (title) title.textContent = f.path;
  if (img) img.src = `data:${getImageMime(f.path)};base64,${f.content}`;
  if (snippet) snippet.textContent = `\\includegraphics[width=0.7\\linewidth]{${f.path}}`;
  modal?.classList.remove('hidden');
}

export function insertPreviewedImageTex(): void {
  if (!previewedImagePath) return;
  insertEditorSnippet(`\\begin{center}\n\t\\includegraphics[width=0.7\\linewidth]{${previewedImagePath}}\n\\end{center}\n`);
  closeProjectImageModal();
  showCompactStatus(`✓ Đã chèn \\includegraphics{${previewedImagePath}}`);
}

export function downloadPreviewedImage(): void {
  if (!previewedImagePath) return;
  downloadProjectFileByPath(previewedImagePath);
}

export function selectProjectFile(path: string): void {
  const f = state.projectFiles.find((x) => x.path === path);
  if (!f) return;
  if (f.isBinary) {
    if (IMAGE_EXT_RE.test(f.path)) {
      openProjectImagePreview(f.path);
    } else {
      showCompactStatus(`"${f.path}" là file nhị phân — tự động gửi kèm khi biên dịch PDF`);
    }
    return;
  }
  // Cache current EditorState (preserving Undo/Redo stack per open file!)
  if (editorView && state.activeFilePath) {
    docStateCache.set(state.activeFilePath, editorView.state);
  }
  state.activeFilePath = path;
  if (!state.openTabs.includes(path)) state.openTabs.push(path);
  saveProjectState(true);
  renderProjectFileList();
  loadActiveFileIntoEditor();
}

export function setMainFile(path: string): void {
  state.projectFiles.forEach((f) => {
    f.isMain = f.path === path;
  });
  saveProjectState(true);
  renderProjectFileList();
  showCompactStatus(`★ Đã đặt "${path}" làm file biên dịch chính`);
}

export function insertInputRef(path: string): void {
  const f = state.projectFiles.find((x) => x.path === path);
  if (!f) return;
  if (IMAGE_EXT_RE.test(f.path)) {
    insertEditorSnippet(`\\includegraphics[width=0.7\\linewidth]{${f.path}}`);
    showCompactStatus(`✓ Đã chèn \\includegraphics{${f.path}}`);
    return;
  }
  const ref = getFileInputRef(f.path);
  insertEditorSnippet(`\\input{${ref}}`);
  showCompactStatus(`✓ Đã chèn \\input{${ref}}`);
}

export function downloadProjectFileByPath(path: string): void {
  const f = state.projectFiles.find((x) => x.path === path);
  if (!f) return;
  if (!f.isBinary) {
    downloadTex(f.path.split('/').pop() || f.path, f.content);
    showCompactStatus(`✓ Đã tải ${f.path}`);
    return;
  }
  const binStr = atob(f.content);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
  const blob = new Blob([bytes], { type: IMAGE_EXT_RE.test(f.path) ? getImageMime(f.path) : 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = f.path.split('/').pop() || f.path;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  showCompactStatus(`✓ Đã tải ${a.download}`);
}

export function renameProjectFile(idx: number): void {
  const target = state.projectFiles[idx];
  if (!target) return;
  const oldPath = target.path;
  const raw = prompt(`Đổi tên / di chuyển file "${oldPath}" (có thể nhập cả thư mục, VD: chuong1/bai2.tex):`, oldPath);
  if (!raw || !raw.trim()) return;
  const nextPath = normalizeRelPath(raw);
  if (!nextPath || nextPath === oldPath) return;
  if (state.projectFiles.some((f, i) => i !== idx && f.path === nextPath)) {
    alert(`Đã tồn tại file "${nextPath}" trong dự án!`);
    return;
  }

  // Migrate cached EditorState
  const cached = docStateCache.get(oldPath);
  if (cached) {
    docStateCache.delete(oldPath);
    docStateCache.set(nextPath, cached);
  }
  target.path = nextPath;
  state.openTabs = state.openTabs.map((p) => (p === oldPath ? nextPath : p));
  if (state.activeFilePath === oldPath) state.activeFilePath = nextPath;

  // Update \input{oldRef} references if user confirms
  const oldRef = getFileInputRef(oldPath);
  const nextRef = getFileInputRef(nextPath);
  if (!target.isBinary && oldRef !== nextRef) {
    const escapedOld = oldRef.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const refRe = new RegExp(`(\\\\(?:input|include|subfile)\\s*\\{\\s*)${escapedOld}(\\.tex)?(\\s*\\})`, 'g');
    let refMatches = 0;
    for (const f of state.projectFiles) {
      if (f.isBinary) continue;
      const m = f.content.match(refRe);
      if (m) refMatches += m.length;
    }
    if (refMatches > 0 && confirm(`Phát hiện ${refMatches} chỗ gọi \\input{${oldRef}}. Tự động cập nhật thành \\input{${nextRef}}?`)) {
      for (const f of state.projectFiles) {
        if (f.isBinary) continue;
        const updated = f.content.replace(refRe, `$1${nextRef}$2$3`);
        if (updated !== f.content) {
          f.content = updated;
          docStateCache.delete(f.path);
        }
      }
    }
  }

  saveProjectState(true);
  renderProjectFileList();
  loadActiveFileIntoEditor();
  showCompactStatus(`✓ Đã đổi tên: ${oldPath} → ${nextPath}`);
}

export function duplicateProjectFile(idx: number): void {
  const src = state.projectFiles[idx];
  if (!src) return;
  const dotIdx = src.path.lastIndexOf('.');
  const slashIdx = src.path.lastIndexOf('/');
  const hasExt = dotIdx > slashIdx;
  const stem = hasExt ? src.path.slice(0, dotIdx) : src.path;
  const ext = hasExt ? src.path.slice(dotIdx) : '';
  let candidate = `${stem}_copy${ext}`;
  let n = 2;
  while (state.projectFiles.some((f) => f.path === candidate)) {
    candidate = `${stem}_copy${n}${ext}`;
    n++;
  }
  state.projectFiles.push({
    path: candidate,
    content: src.content,
    isMain: false,
    isBinary: src.isBinary,
  });
  if (!src.isBinary) {
    state.activeFilePath = candidate;
    if (!state.openTabs.includes(candidate)) state.openTabs.push(candidate);
  }
  saveProjectState(true);
  renderProjectFileList();
  loadActiveFileIntoEditor();
  showCompactStatus(`✓ Đã nhân bản thành ${candidate}`);
}

export function deleteProjectFolder(folderPath: string): void {
  const prefix = folderPath.endsWith('/') ? folderPath : folderPath + '/';
  const targets = state.projectFiles.filter((f) => f.path.startsWith(prefix));
  if (!targets.length) return;
  if (!confirm(`Xóa thư mục "${folderPath}" và toàn bộ ${targets.length} file bên trong?`)) return;
  for (const t of targets) {
    docStateCache.delete(t.path);
    state.openTabs = state.openTabs.filter((p) => p !== t.path);
  }
  state.projectFiles = state.projectFiles.filter((f) => !f.path.startsWith(prefix));
  if (!state.projectFiles.some((f) => f.isMain) && state.projectFiles.length) {
    const firstText = state.projectFiles.find((f) => !f.isBinary);
    if (firstText) firstText.isMain = true;
  }
  if (!state.projectFiles.some((f) => f.path === state.activeFilePath)) {
    const nextText = state.projectFiles.find((f) => !f.isBinary);
    state.activeFilePath = nextText ? nextText.path : '';
  }
  collapsedProjectFolders.delete(folderPath);
  saveProjectState(true);
  renderProjectFileList();
  loadActiveFileIntoEditor();
  showCompactStatus(`✓ Đã xóa thư mục "${folderPath}" (${targets.length} file)`);
}

export function resetProjectToNew(): void {
  if (!confirm('Xóa toàn bộ file hiện tại để bắt đầu dự án mới với main.tex mẫu? (Nên bấm Tải ZIP sao lưu trước nếu cần.)')) return;
  docStateCache.clear();
  collapsedProjectFolders.clear();
  state.projectFiles = [{ path: 'main.tex', content: DEFAULT_EDITOR_TEMPLATE, isMain: true, isBinary: false }];
  state.activeFilePath = 'main.tex';
  state.openTabs = ['main.tex'];
  saveProjectState(true);
  renderProjectFileList();
  loadActiveFileIntoEditor();
  showCompactStatus('✓ Đã tạo dự án mới (main.tex)');
}

export function closeFileContextMenu(): void {
  document.getElementById('file-context-menu')?.classList.add('hidden');
}

function positionContextMenu(menu: HTMLElement, ev: MouseEvent): void {
  menu.classList.remove('hidden');
  menu.style.left = `${ev.clientX}px`;
  menu.style.top = `${ev.clientY}px`;
  const rect = menu.getBoundingClientRect();
  const maxX = window.innerWidth - rect.width - 8;
  const maxY = window.innerHeight - rect.height - 8;
  if (ev.clientX > maxX) menu.style.left = `${Math.max(8, maxX)}px`;
  if (ev.clientY > maxY) menu.style.top = `${Math.max(8, maxY)}px`;
}

export function openFileContextMenu(ev: MouseEvent, idx: number): void {
  ev.preventDefault();
  ev.stopPropagation();
  const f = state.projectFiles[idx];
  const menu = document.getElementById('file-context-menu');
  if (!f || !menu) return;
  const isTex = /\.tex$/i.test(f.path);
  const canInsert = isTex || IMAGE_EXT_RE.test(f.path);
  menu.innerHTML = `
    <div class="px-2.5 py-1 text-[10px] font-bold text-slate-400 border-b border-slate-100 truncate mono">${escapeHtml(f.path)}</div>
    ${canInsert ? `<button type="button" onclick="closeFileContextMenu();insertInputRef('${escapeJsAttr(f.path)}')" class="ctx-menu-item">↗ Chèn ${IMAGE_EXT_RE.test(f.path) ? '\\includegraphics' : '\\input{...}'}</button>` : ''}
    ${!f.isBinary && !f.isMain ? `<button type="button" onclick="closeFileContextMenu();setMainFile('${escapeJsAttr(f.path)}')" class="ctx-menu-item">★ Đặt làm file Main</button>` : ''}
    <button type="button" onclick="closeFileContextMenu();renameProjectFile(${idx})" class="ctx-menu-item">✏ Đổi tên / Di chuyển</button>
    <button type="button" onclick="closeFileContextMenu();duplicateProjectFile(${idx})" class="ctx-menu-item">📄 Tạo bản sao</button>
    <button type="button" onclick="closeFileContextMenu();downloadProjectFileByPath('${escapeJsAttr(f.path)}')" class="ctx-menu-item">⬇ Tải file này về</button>
    ${state.projectFiles.length > 1 ? `<div class="border-t border-slate-100 my-0.5"></div><button type="button" onclick="closeFileContextMenu();deleteProjectFile(${idx})" class="ctx-menu-item text-rose-600 hover:bg-rose-50">🗑 Xóa file</button>` : ''}
  `;
  positionContextMenu(menu, ev);
}

export function openFolderContextMenu(ev: MouseEvent, folderPath: string): void {
  ev.preventDefault();
  ev.stopPropagation();
  const menu = document.getElementById('file-context-menu');
  if (!menu) return;
  const isCollapsed = collapsedProjectFolders.has(folderPath);
  menu.innerHTML = `
    <div class="px-2.5 py-1 text-[10px] font-bold text-slate-400 border-b border-slate-100 truncate mono">📁 ${escapeHtml(folderPath)}</div>
    <button type="button" onclick="closeFileContextMenu();createNewProjectFile('${escapeJsAttr(folderPath)}')" class="ctx-menu-item">＋ Tạo file trong thư mục</button>
    <button type="button" onclick="closeFileContextMenu();toggleProjectFolder('${escapeJsAttr(folderPath)}')" class="ctx-menu-item">${isCollapsed ? '📂 Mở rộng' : '📁 Thu gọn'}</button>
    <div class="border-t border-slate-100 my-0.5"></div>
    <button type="button" onclick="closeFileContextMenu();deleteProjectFolder('${escapeJsAttr(folderPath)}')" class="ctx-menu-item text-rose-600 hover:bg-rose-50">🗑 Xóa cả thư mục</button>
  `;
  positionContextMenu(menu, ev);
}

export function initFilePaneEnhancements(): void {
  const pane = document.getElementById('pane-files');
  const overlay = document.getElementById('pane-files-drop-overlay');
  if (pane && !pane.dataset.dndReady) {
    pane.dataset.dndReady = '1';
    let dragDepth = 0;
    pane.addEventListener('dragenter', (e) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
      dragDepth++;
      overlay?.classList.remove('hidden');
    });
    pane.addEventListener('dragover', (e) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
    });
    pane.addEventListener('dragleave', () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) overlay?.classList.add('hidden');
    });
    pane.addEventListener('drop', (e) => {
      e.preventDefault();
      dragDepth = 0;
      overlay?.classList.add('hidden');
      if (e.dataTransfer?.files?.length) {
        void uploadProjectFiles(e.dataTransfer.files, false);
      }
    });
  }

  document.addEventListener('click', (e) => {
    const menu = document.getElementById('file-context-menu');
    if (menu && !menu.classList.contains('hidden') && !menu.contains(e.target as Node)) {
      closeFileContextMenu();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeFileContextMenu();
      closeProjectImageModal();
    }
  });
}

export function deleteProjectFile(idx: number): void {
  const target = state.projectFiles[idx];
  if (!target || !confirm(`Xóa file "${target.path}" khỏi dự án?`)) return;
  docStateCache.delete(target.path);
  state.projectFiles.splice(idx, 1);
  state.openTabs = state.openTabs.filter((p) => p !== target.path);
  if (!state.projectFiles.some((f) => f.isMain) && state.projectFiles.length) {
    const firstText = state.projectFiles.find((f) => !f.isBinary);
    if (firstText) firstText.isMain = true;
  }
  if (state.activeFilePath === target.path && state.projectFiles.length) {
    const nextText = state.projectFiles.find((f) => !f.isBinary);
    state.activeFilePath = nextText ? nextText.path : state.projectFiles[0].path;
  }
  saveProjectState(true);
  renderProjectFileList();
  loadActiveFileIntoEditor();
}

export function createNewProjectFile(folderPrefix = ''): void {
  const defaultName = folderPrefix ? `${folderPrefix.replace(/\/+$/, '')}/bai_moi.tex` : 'data1.tex';
  const name = prompt('Nhập tên file nguồn mới (VD: cau_hoi_1.tex hoặc chuong1/bai1.tex):', defaultName);
  if (!name || !name.trim()) return;
  const cleanName = normalizeRelPath(name);
  if (!cleanName) return;
  if (state.projectFiles.some((f) => f.path === cleanName)) {
    alert('File này đã tồn tại trong dự án!');
    return;
  }
  if (editorView && state.activeFilePath) {
    docStateCache.set(state.activeFilePath, editorView.state);
  }
  state.projectFiles.push({
    path: cleanName,
    content: `% File nguồn ${cleanName}\n`,
    isMain: false,
    isBinary: false,
  });
  state.activeFilePath = cleanName;
  if (!state.openTabs.includes(cleanName)) state.openTabs.push(cleanName);
  saveProjectState(true);
  renderProjectFileList();
  loadActiveFileIntoEditor();
}

export async function uploadProjectFiles(fileList: FileList | File[] | null, isFolder = false): Promise<void> {
  if (!fileList || !fileList.length) return;
  let added = 0;
  let texAdded = 0;
  let hasZip = false;

  const ignoreRe =
    /(^|\/)(\.DS_Store|Thumbs\.db|\.git\/|__MACOSX\/)|\.(aux|log|out|toc|synctex\.gz|fls|fdb_latexmk|nav|snm|vrb)$/i;
  const textExtRe = /\.(tex|sty|cls|txt|bib|cfg|def|clo|bst|md)$/i;

  const upsertProjectEntry = (relPath: string, content: string, isBinary: boolean, autoOpen: boolean) => {
    const cleanPath = relPath.replace(/^\/+/, '');
    if (!cleanPath || ignoreRe.test(cleanPath)) return;
    docStateCache.delete(cleanPath);
    const looksLikeMain =
      !isBinary && (/\\documentclass\b/.test(content) || /(^|\/)main\.tex$/i.test(cleanPath));
    const entry: ProjectFile = { path: cleanPath, content, isMain: looksLikeMain, isBinary };
    if (looksLikeMain) {
      state.projectFiles.forEach((f) => {
        f.isMain = false;
      });
    }
    const existingIdx = state.projectFiles.findIndex((f) => f.path === cleanPath);
    if (existingIdx >= 0) state.projectFiles[existingIdx] = entry;
    else state.projectFiles.push(entry);
    if (/\.tex$/i.test(cleanPath)) texAdded++;
    if (autoOpen && !isBinary) {
      state.activeFilePath = cleanPath;
      if (!state.openTabs.includes(cleanPath)) state.openTabs.push(cleanPath);
    }
    added++;
  };

  if (isFolder && state.projectFiles.length > 0) {
    if (
      confirm(
        'Bạn đang tải lên một thư mục dự án mới.\n• Bấm OK để THAY THẾ dự án hiện tại.\n• Bấm Cancel để GỘP THÊM vào dự án hiện tại.'
      )
    ) {
      state.projectFiles = [];
      docStateCache.clear();
    }
  }

  if (isFolder) {
    state.openTabs = [];
    state.activeFilePath = '';
  }

  for (const file of Array.from(fileList)) {
    const rawRel = isFolder && file.webkitRelativePath ? file.webkitRelativePath : file.name;
    if (ignoreRe.test(rawRel)) continue;

    if (!isFolder && /\.zip$/i.test(file.name)) {
      hasZip = true;
      state.openTabs = [];
      state.activeFilePath = '';
      docStateCache.clear();
      try {
        const zip = await JSZip.loadAsync(file);
        const zKeys = Object.keys(zip.files).sort();
        const nonDirKeys = zKeys.filter((k) => !zip.files[k].dir && !ignoreRe.test(k));
        let commonPrefix = '';
        if (nonDirKeys.length && nonDirKeys.every((k) => k.includes('/'))) {
          const firstSeg = nonDirKeys[0].split('/')[0] + '/';
          if (nonDirKeys.every((k) => k.startsWith(firstSeg))) commonPrefix = firstSeg;
        }
        for (const k of nonDirKeys) {
          const rel = commonPrefix ? k.slice(commonPrefix.length) : k;
          if (textExtRe.test(rel)) {
            const txt = (await zip.files[k].async('string')).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
            upsertProjectEntry(rel, txt, false, false);
          } else {
            const b64 = await zip.files[k].async('base64');
            upsertProjectEntry(rel, b64, true, false);
          }
        }
        continue;
      } catch (err) {
        console.warn('Lỗi giải nén project ZIP:', err);
      }
    }

    let targetPath = rawRel;
    if (isFolder && rawRel.includes('/')) {
      targetPath = rawRel.slice(rawRel.indexOf('/') + 1);
    }
    const isText = textExtRe.test(file.name) || (file.type && file.type.startsWith('text/'));
    if (isText) {
      const text = (await file.text()).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
      upsertProjectEntry(targetPath, text, false, !isFolder);
    } else {
      const b64 = await fileToBase64(file);
      upsertProjectEntry(targetPath, b64, true, false);
    }
  }

  if (isFolder || hasZip) {
    const chkTexOnly = document.getElementById('chk-project-tex-only') as HTMLInputElement | null;
    if (chkTexOnly) chkTexOnly.checked = true;
    state.openTabs = [];
    state.activeFilePath = '';
  }

  const f1 = document.getElementById('project-files-input') as HTMLInputElement | null;
  const f2 = document.getElementById('project-folder-input') as HTMLInputElement | null;
  if (f1) f1.value = '';
  if (f2) f2.value = '';

  saveProjectState(true);
  renderProjectFileList();
  loadActiveFileIntoEditor();
  showCompactStatus(
    isFolder || hasZip ? `✓ Đã nạp ${texAdded} file .tex (tổng ${added} file)` : `✓ Đã nạp ${added} file`
  );
}

/**
 * Invalidate cached EditorState when project files are replaced externally (e.g. Drive pull or template apply).
 */
export function resetEditorCache(): void {
  docStateCache.clear();
}

export function loadActiveFileIntoEditor(): void {
  const view = ensureEditorView();
  if (!view) return;
  renderEditorTabs();

  const f = getActiveFile();
  const nameEl = document.getElementById('editor-active-filename');

  suppressEditorChange = true;
  try {
    if (!f) {
      if (nameEl) nameEl.textContent = 'Chưa mở file nào';
      view.setState(EditorState.create({ doc: '', extensions: createExtensions() }));
      const info = document.getElementById('editor-cursor-info');
      if (info) info.textContent = 'Bấm chọn một file .tex ở cột trái để mở';
      const paper = document.getElementById('editor-live-paper');
      if (paper) {
        paper.innerHTML =
          '<div class="py-16 text-center text-slate-400 font-sans text-sm space-y-2"><div class="text-3xl">📂</div><p class="font-semibold text-slate-600">Chưa mở file nào trong trình soạn thảo</p><p class="text-xs">Hãy bấm chọn một file <span class="mono font-semibold text-indigo-600">.tex</span> ở cột <b>📁 File dự án</b> bên trái để bắt đầu chỉnh sửa.</p></div>';
      }
      return;
    }

    if (nameEl) nameEl.textContent = f.path + (f.isMain ? ' (main)' : '');
    const cached = docStateCache.get(f.path);
    const expectedDoc = f.isBinary ? '' : f.content || '';
    if (cached && cached.doc.toString() === expectedDoc) {
      view.setState(cached);
    } else {
      const nextState = EditorState.create({ doc: expectedDoc, extensions: createExtensions() });
      docStateCache.set(f.path, nextState);
      view.setState(nextState);
    }
  } finally {
    suppressEditorChange = false;
  }

  updateCursorInfo();
  renderLivePreviewNow();
}

export function updateCursorInfo(): void {
  if (!editorView) return;
  const info = document.getElementById('editor-cursor-info');
  const pos = editorView.state.selection.main.head;
  const line = editorView.state.doc.lineAt(pos).number;
  const total = editorView.state.doc.lines;
  if (info) info.textContent = `Dòng ${line} / ${total} • Tự động lưu`;
  syncPreviewToLine(line, true);
}

export function toggleEditorComment(): void {
  const view = ensureEditorView();
  if (!view) return;
  const { from, to } = view.state.selection.main;
  const startLine = view.state.doc.lineAt(from);
  let endLine = view.state.doc.lineAt(to);
  if (to > from && endLine.from === to) {
    endLine = view.state.doc.line(endLine.number - 1);
  }

  const lines: string[] = [];
  for (let n = startLine.number; n <= endLine.number; n++) {
    lines.push(view.state.doc.line(n).text);
  }
  const nonEmpty = lines.filter((l) => l.trim().length > 0);
  const allCommented = nonEmpty.length > 0 && nonEmpty.every((l) => /^\s*%/.test(l));

  const newLines = allCommented
    ? lines.map((l) => l.replace(/^(\s*)% ?/, '$1'))
    : lines.map((l) => (l.length === 0 && lines.length > 1 ? l : '% ' + l));

  const replacement = newLines.join('\n');
  view.dispatch({
    changes: { from: startLine.from, to: endLine.to, insert: replacement },
    selection: { anchor: startLine.from, head: startLine.from + replacement.length },
  });
  view.focus();
  showCompactStatus(allCommented ? 'Đã bỏ comment (%)' : 'Đã comment (%)');
}

function resolveProjectFileRef(refRaw: string, currentFilePath: string): ProjectFile | null {
  const ref = String(refRaw || '').trim().replace(/^\.\//, '').replace(/\\/g, '/');
  if (!ref) return null;
  const baseDir =
    currentFilePath && currentFilePath.includes('/')
      ? currentFilePath.slice(0, currentFilePath.lastIndexOf('/'))
      : '';

  const candidates: string[] = [];
  if (baseDir) candidates.push(`${baseDir}/${ref}`, `${baseDir}/${ref}.tex`);
  candidates.push(ref, `${ref}.tex`, `${ref}.sty`, `${ref}.cls`);

  for (const c of candidates) {
    const exact = state.projectFiles.find((f) => f.path === c);
    if (exact) return exact;
  }
  for (const c of candidates) {
    const cl = c.toLowerCase();
    const ci = state.projectFiles.find((f) => f.path.toLowerCase() === cl);
    if (ci) return ci;
  }
  const tail = ref.split('/').pop()?.toLowerCase() || '';
  return (
    state.projectFiles.find((f) => {
      const b = f.path.split('/').pop()?.toLowerCase() || '';
      return b === tail || b === `${tail}.tex`;
    }) || null
  );
}

export function insertEditorSnippet(snippet: string): void {
  const view = ensureEditorView();
  if (!view) return;
  const { from, to } = view.state.selection.main;
  view.dispatch({
    changes: { from, to, insert: snippet },
    selection: { anchor: from + snippet.length },
  });
  view.focus();
}

export function insertRawTexIntoEditor(tex: string): void {
  switchTab('editor');
  const view = ensureEditorView();
  if (!view) return;
  const docText = view.state.doc.toString();
  const endDocIdx = docText.lastIndexOf('\\end{document}');
  if (endDocIdx !== -1) {
    view.dispatch({
      changes: { from: endDocIdx, to: endDocIdx, insert: tex + '\n\n' },
      selection: { anchor: endDocIdx + tex.length },
    });
  } else {
    const sep = docText.trim() ? '\n\n' : '';
    const end = view.state.doc.length;
    view.dispatch({
      changes: { from: end, to: end, insert: sep + tex + '\n' },
      selection: { anchor: end + sep.length + tex.length },
    });
  }
  view.focus();
  showCompactStatus('✓ Đã chèn vào Soạn thảo');
}

export function loadSampleIntoEditor(): void {
  const f = getActiveFile();
  if (!f || f.isBinary) return;
  if (f.content.trim() && !confirm(`Thay thế nội dung "${f.path}" bằng mẫu đề ex_test?`)) return;
  f.content = DEFAULT_EDITOR_TEMPLATE;
  docStateCache.delete(f.path);
  saveProjectState(true);
  loadActiveFileIntoEditor();
}

export async function openFileInEditor(file: File | null): Promise<void> {
  if (!file) return;
  await uploadProjectFiles([file], false);
  const inp = document.getElementById('editor-file-input') as HTMLInputElement | null;
  if (inp) inp.value = '';
}

export function downloadActiveFile(): void {
  const f = getActiveFile();
  if (!f || f.isBinary) return;
  downloadTex(f.path, f.content);
}

/**
 * Download the entire LaTeX project as a clean .zip archive (Overleaf / TeXstudio ready),
 * automatically bundling local ex_test.sty if referenced and not already present.
 */
export async function downloadProjectZip(): Promise<void> {
  if (!state.projectFiles.length) {
    alert('Dự án chưa có file nào để đóng gói.');
    return;
  }

  try {
    showCompactStatus('📦 Đang nén toàn bộ dự án (.zip)...');
    const zip = new JSZip();
    let usesExTest = false;
    let hasExTest = false;

    for (const f of state.projectFiles) {
      if (/(^|\/)ex_test\.sty$/i.test(f.path)) hasExTest = true;
      if (f.isBinary) {
        zip.file(f.path, f.content, { base64: true });
      } else {
        if (/ex_test/.test(f.content)) usesExTest = true;
        zip.file(f.path, f.content);
      }
    }

    let bundledExTest = false;
    if (usesExTest && !hasExTest) {
      try {
        const sty = await getExTestSty();
        zip.file('ex_test.sty', sty);
        bundledExTest = true;
      } catch {
        // Still export ZIP even if ex_test.sty couldn't be fetched
      }
    }

    const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const stamp = new Date().toISOString().slice(0, 10);
    a.download = `dangmath_project_${stamp}.zip`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    showCompactStatus(
      `✓ Đã tải ${a.download} (${state.projectFiles.length} file${bundledExTest ? ' + ex_test.sty' : ''})`
    );
  } catch (err) {
    showCompactStatus('Lỗi nén dự án: ' + (err instanceof Error ? err.message : String(err)), true);
  }
}

export function jumpEditorToLine(startLine: number): void {
  const view = ensureEditorView();
  if (!view) return;
  const targetNum = Math.max(1, Math.min(startLine, view.state.doc.lines));
  const lineObj = view.state.doc.line(targetNum);
  view.dispatch({
    selection: { anchor: lineObj.from, head: lineObj.to },
    effects: EditorView.scrollIntoView(lineObj.from, { y: 'center' }),
  });
  view.focus();

  syncPreviewToLine(targetNum, false);
  const info = document.getElementById('editor-cursor-info');
  if (info) info.textContent = `Dòng ${targetNum} / ${view.state.doc.lines} • Đã đồng bộ`;
}

// Keep unused imports clean (indentMore reserved for future toolbar button)
void indentMore;

export function onTexCompilerChange(): void {
  const sel = document.getElementById('tex-compiler-select') as HTMLSelectElement | null;
  if (!sel) return;
  saveTexCompiler(sel.value as TexCompiler);
  showCompactStatus(`Trình biên dịch: ${sel.value}`);
}

export function onTexBackendChange(): void {
  const sel = document.getElementById('tex-backend-select') as HTMLSelectElement | null;
  if (!sel) return;
  saveCompileBackend(sel.value as CompileBackend);
  void refreshLocalBridgeIndicator();
}

export async function refreshLocalBridgeIndicator(forceProbe = false): Promise<void> {
  const cSel = document.getElementById('tex-compiler-select') as HTMLSelectElement | null;
  const bSel = document.getElementById('tex-backend-select') as HTMLSelectElement | null;
  if (cSel) cSel.value = getSavedTexCompiler();
  const backend = getSavedCompileBackend();
  if (bSel) bSel.value = backend;

  const dot = document.getElementById('local-bridge-dot');
  const badge = document.getElementById('local-bridge-badge');
  if (!dot || !badge) return;

  if (!forceProbe && backend === 'online') {
    dot.className = 'w-1.5 h-1.5 rounded-full bg-slate-400';
    return;
  }
  if (!forceProbe && backend === 'auto') {
    dot.className = 'w-1.5 h-1.5 rounded-full bg-sky-400';
    badge.title =
      'Chế độ Tự động: sẽ ưu tiên Local TeX Bridge nếu đang chạy, nếu không sẽ dùng Online. Bấm để tải local_tex_bridge.py.';
    return;
  }

  const st = await checkLocalBridge(400);
  if (st.ok) {
    dot.className = 'w-1.5 h-1.5 rounded-full bg-emerald-500';
    badge.title = 'Đã kết nối Local TeX Bridge (TeX Live / MiKTeX trên máy bạn) — biên dịch nhanh & chuẩn TikZ 100%!';
  } else {
    dot.className = 'w-1.5 h-1.5 rounded-full bg-slate-400';
    badge.title =
      'Chưa bật Local TeX Bridge. Bấm để tải local_tex_bridge.py và chạy: python local_tex_bridge.py (dùng trực tiếp TeX Live / MiKTeX trên máy bạn)';
  }
}

export function jumpToFileAndLine(fileRef: string | undefined, lineNum: number): void {
  if (fileRef) {
    const targetNorm = normalizeRelPath(fileRef).toLowerCase();
    const matched =
      state.projectFiles.find((f) => normalizeRelPath(f.path).toLowerCase() === targetNorm) ||
      state.projectFiles.find((f) => f.path.toLowerCase().endsWith('/' + targetNorm));
    if (matched && !matched.isBinary && matched.path !== state.activeFilePath) {
      selectProjectFile(matched.path);
    }
  }
  jumpEditorToLine(lineNum);
}

export async function compileEditorLatex(activeOnly = false): Promise<void> {
  const mainFile =
    state.projectFiles.find((f) => f.isMain && !f.isBinary) ||
    state.projectFiles.find((f) => !f.isBinary);
  const activeFile = getActiveFile();
  const targetFile = activeOnly ? (activeFile && !activeFile.isBinary ? activeFile : mainFile) : mainFile;

  const statusEl = document.getElementById('editor-status');
  const btn = document.getElementById('btn-editor-compile') as HTMLButtonElement | null;
  const btnAct = document.getElementById('btn-editor-compile-active') as HTMLButtonElement | null;
  const iframe = document.getElementById('editor-pdf-iframe') as HTMLIFrameElement | null;
  const placeholder = document.getElementById('editor-pdf-placeholder');
  const dlLink = document.getElementById('editor-pdf-download') as HTMLAnchorElement | null;
  const meta = document.getElementById('editor-pdf-meta');

  if (!targetFile || !targetFile.content.trim()) {
    alert(
      activeOnly
        ? 'Chưa mở file .tex nào để dịch nhanh.'
        : 'Chưa có file main.tex có nội dung để biên dịch.'
    );
    return;
  }

  const compiler = getSavedTexCompiler();
  const backend = getSavedCompileBackend();

  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Đang dịch...';
  }
  if (btnAct) btnAct.disabled = true;
  if (statusEl) {
    statusEl.className = 'text-xs rounded-lg p-2.5 border bg-indigo-50 border-indigo-200 text-indigo-800';
    statusEl.textContent = activeOnly
      ? `Đang dịch nhanh ${targetFile.path} (${compiler})...`
      : `Đang tối ưu & biên dịch ${targetFile.path} (${compiler})...`;
    statusEl.classList.remove('hidden');
  }

  try {
    let entryContent = targetFile.content;
    let entryPath = targetFile.path;

    if (activeOnly && !/\\documentclass\b/.test(entryContent)) {
      let preamble = buildFullMathPreamble('loigiai');
      if (mainFile?.content) {
        const bdIdx = mainFile.content.indexOf('\\begin{document}');
        if (bdIdx !== -1) preamble = mainFile.content.slice(0, bdIdx);
      }
      entryContent = preamble + '\n\\begin{document}\n' + entryContent + '\n\\end{document}\n';
      entryPath = '__quick_compile.tex';
    }

    const virtualEntry: ProjectFile = { path: entryPath, content: entryContent, isMain: true, isBinary: false };
    const neededFiles = collectReferencedProjectFiles(virtualEntry, state.projectFiles);

    const resources: Array<Record<string, unknown>> = [{ main: true, path: entryPath, content: entryContent }];
    for (const f of neededFiles) {
      if (f.path === entryPath) continue;
      if (f.isBinary) resources.push({ path: f.path, file: f.content });
      else resources.push({ path: f.path, content: f.content });
    }

    const projectKey = `${mainFile?.path || 'main.tex'}_${state.projectFiles.length}`;
    const result = await runLatexCompile({
      compiler,
      backend,
      projectKey,
      resources,
    });

    if (lastEditorPdfUrl) URL.revokeObjectURL(lastEditorPdfUrl);
    lastEditorPdfUrl = URL.createObjectURL(result.pdfBlob);

    placeholder?.classList.add('hidden');
    if (iframe) iframe.src = lastEditorPdfUrl;
    setPreviewMode('pdf');
    if (dlLink) {
      dlLink.href = lastEditorPdfUrl;
      dlLink.download = targetFile.path.replace(/\.tex$/i, '.pdf');
      dlLink.classList.remove('hidden');
    }

    const modeLabel = result.usedBackend === 'local' ? 'Máy cục bộ' : 'Online';
    const time = new Date().toLocaleTimeString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    if (meta) meta.textContent = `${modeLabel} • ${result.elapsedSec}s`;
    if (statusEl) {
      const warnHtml = result.warnings.length
        ? `<ul class="mt-1.5 list-disc pl-4 text-amber-800 space-y-0.5">${result.warnings.map((w) => `<li>${escapeHtml(w.text)}</li>`).join('')}</ul>`
        : '';
      statusEl.className = 'text-xs rounded-lg p-2.5 border bg-emerald-50 border-emerald-200 text-emerald-800';
      statusEl.innerHTML = `<div>✓ Biên dịch xong <b>${resources.length} file</b> bằng <b>${compiler}</b> (${modeLabel}) trong <b>${result.elapsedSec}s</b> lúc ${time}</div>${warnHtml}`;
    }
    void refreshLocalBridgeIndicator();
  } catch (err) {
    if (statusEl) {
      statusEl.className =
        'text-xs rounded-lg p-2.5 border bg-rose-50 border-rose-200 text-rose-800 max-h-48 overflow-auto space-y-1.5';
      if (err instanceof DOMException && err.name === 'AbortError') {
        statusEl.textContent =
          '⏱ Hết thời gian chờ do file quá lớn hoặc có quá nhiều hình TikZ. Hãy thử "⚡ Dịch file này" hoặc bật Local TeX Bridge (chạy trực tiếp bằng TeX Live / MiKTeX trên máy bạn).';
      } else if (err instanceof LatexCompileError) {
        const warnHtml = err.warnings.length
          ? `<ul class="list-disc pl-4 text-amber-800 space-y-0.5">${err.warnings.map((w) => `<li>${escapeHtml(w.text)}</li>`).join('')}</ul>`
          : '';
        const listHtml = err.parsed.items.length
          ? `<div class="space-y-1">${err.parsed.items
              .map((it) => {
                const loc = `${it.file ? it.file + ':' : ''}${it.line ? 'dòng ' + it.line : ''}`;
                if (it.line) {
                  return `<button type="button" onclick="jumpToFileAndLine('${escapeJsAttr(it.file || '')}', ${it.line})" class="w-full text-left px-2 py-1 rounded bg-white/80 hover:bg-rose-100 border border-rose-200 mono text-[11px] flex gap-2"><span class="font-bold text-rose-700 shrink-0">${escapeHtml(loc || 'Dòng ' + it.line)}</span><span class="truncate">${escapeHtml(it.message)}</span></button>`;
                }
                return `<div class="px-2 py-1 rounded bg-white/60 border border-rose-200 mono text-[11px]">${escapeHtml(it.message)}</div>`;
              })
              .join('')}</div>`
          : '';
        statusEl.innerHTML = `<div class="font-semibold">${escapeHtml(err.parsed.summary)}</div>${warnHtml}${listHtml}`;
      } else {
        statusEl.textContent = err instanceof Error ? err.message : String(err);
      }
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '▶ Biên dịch (F5)';
    }
    if (btnAct) btnAct.disabled = false;
  }
}

export function initEditorShortcuts(): void {
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Control' || e.key === 'Meta') {
      document.getElementById('cm-editor-host')?.classList.add('ctrl-link-mode');
    }
  });
  window.addEventListener('keyup', (e) => {
    if (e.key === 'Control' || e.key === 'Meta') {
      document.getElementById('cm-editor-host')?.classList.remove('ctrl-link-mode');
    }
  });
  window.addEventListener('blur', () => {
    document.getElementById('cm-editor-host')?.classList.remove('ctrl-link-mode');
  });
  window.addEventListener(
    'keydown',
    (e) => {
      const editorSec = document.getElementById('tab-editor');
      if (!editorSec || editorSec.classList.contains('hidden')) return;
      if (e.key === 'F5') {
        e.preventDefault();
        e.stopPropagation();
        void compileEditorLatex(false);
      }
    },
    true
  );
}

export function closeEditorLint(): void {
  document.getElementById('editor-lint-panel')?.classList.add('hidden');
}

export function runEditorLint(): void {
  const snapshot = getEditorSnapshot();
  const panel = document.getElementById('editor-lint-panel');
  const badge = document.getElementById('editor-lint-badge');
  const issues = lintLatexDocument(snapshot.text);

  const errCount = issues.filter((i) => i.severity === 'error').length;
  const warnCount = issues.filter((i) => i.severity === 'warning').length;
  const infoCount = issues.filter((i) => i.severity === 'info').length;

  if (badge) {
    if (errCount > 0) {
      badge.textContent = String(errCount + warnCount);
      badge.className = 'px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-rose-600 text-white';
    } else if (warnCount > 0) {
      badge.textContent = String(warnCount);
      badge.className = 'px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-amber-500 text-white';
    } else {
      badge.textContent = '✓';
      badge.className = 'px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-emerald-600 text-white';
    }
  }

  if (!panel) return;
  panel.classList.remove('hidden');

  if (!issues.length) {
    panel.className =
      'text-xs rounded-lg px-3 py-2 border bg-emerald-50 border-emerald-200 text-emerald-800 flex items-center justify-between';
    panel.innerHTML =
      '<span>✓ <b>Không phát hiện lỗi!</b> Cấu trúc môi trường, ngoặc nhọn, công thức `$`, câu hỏi `ex_test` và bảng biểu đều ổn.</span><button type="button" onclick="closeEditorLint()" class="text-slate-400 hover:text-slate-700 font-bold ml-2">✕</button>';
    showCompactStatus('✓ Kiểm tra đề: không có lỗi');
    return;
  }

  const sevBadge: Record<string, string> = {
    error: 'bg-rose-100 text-rose-800 border-rose-200',
    warning: 'bg-amber-100 text-amber-800 border-amber-200',
    info: 'bg-sky-100 text-sky-800 border-sky-200',
  };
  const sevLabel: Record<string, string> = {
    error: 'LỖI',
    warning: 'CẢNH BÁO',
    info: 'GỢI Ý',
  };

  panel.className = 'text-xs rounded-lg p-2.5 border bg-white border-slate-300 shadow-xs space-y-1.5 max-h-48 overflow-auto';
  panel.innerHTML =
    `<div class="flex items-center justify-between border-b border-slate-100 pb-1">
      <div class="font-bold text-slate-800">🩺 Kết quả kiểm tra <span class="text-rose-600">${errCount} lỗi</span> • <span class="text-amber-600">${warnCount} cảnh báo</span> • <span class="text-sky-600">${infoCount} gợi ý</span> <span class="font-normal text-slate-400">(bấm dòng để nhảy thẳng tới code)</span></div>
      <button type="button" onclick="closeEditorLint()" class="text-slate-400 hover:text-slate-700 font-bold px-1">✕</button>
    </div>
    <div class="space-y-1">` +
    issues
      .map(
        (it) =>
          `<button type="button" onclick="jumpEditorToLine(${it.line})" class="w-full text-left px-2 py-1 rounded border ${sevBadge[it.severity]} hover:brightness-95 flex items-center gap-2">
            <span class="font-bold text-[10px] shrink-0">${sevLabel[it.severity]}</span>
            <span class="mono font-bold text-[11px] shrink-0">Dòng ${it.line}</span>
            <span class="truncate">${escapeHtml(it.message)}</span>
          </button>`
      )
      .join('') +
    '</div>';

  showCompactStatus(`🩺 Kiểm tra xong: ${errCount} lỗi, ${warnCount} cảnh báo`, errCount > 0);
}

