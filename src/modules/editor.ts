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
import { renderLivePreviewNow, syncPreviewToLine } from './latexPreview';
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
  autoPdfTimer = window.setTimeout(() => void compileEditorLatex(false), 3000);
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
  const texCount = state.projectFiles.filter((f) => /\.tex$/i.test(f.path)).length;
  const cntEl = document.getElementById('project-file-count');
  if (cntEl) cntEl.textContent = `${texCount}/${state.projectFiles.length}`;

  const indexed = state.projectFiles.map((f, idx) => ({
    f,
    idx,
    isTex: /\.tex$/i.test(f.path),
  }));
  const filtered = texOnly ? indexed.filter((x) => x.isTex) : indexed;

  if (!filtered.length) {
    el.innerHTML = '<div class="p-3 text-center text-[11px] text-slate-400">Không có file .tex nào.</div>';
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
    const pad = depth * 12 + 6;
    const folderNames = Object.keys(node.folders).sort((a, b) => a.localeCompare(b));

    for (const fname of folderNames) {
      const sub = node.folders[fname];
      const isCollapsed = collapsedProjectFolders.has(sub.path);
      const totalInSub = countNodeFiles(sub);
      const chevron = isCollapsed
        ? '<svg class="w-3 h-3 shrink-0 opacity-60" viewBox="0 0 16 16" fill="currentColor"><path d="M6 4l4 4-4 4V4z"/></svg>'
        : '<svg class="w-3 h-3 shrink-0 opacity-60" viewBox="0 0 16 16" fill="currentColor"><path d="M4 6l4 4 4-4H4z"/></svg>';
      const folderSvg = isCollapsed
        ? '<svg class="w-3.5 h-3.5 shrink-0 text-amber-500" viewBox="0 0 20 20" fill="currentColor"><path d="M2 6a2 2 0 012-2h4l2 2h6a2 2 0 012 2v6a2 2 0 01-2 2H4a2 2 0 01-2-2V6z"/></svg>'
        : '<svg class="w-3.5 h-3.5 shrink-0 text-amber-400" viewBox="0 0 20 20" fill="currentColor"><path d="M2 6a2 2 0 012-2h4l2 2h6a2 2 0 012 2v1H3.5L2 14V6z"/><path d="M2.5 10h15l-1.3 5.2A1.5 1.5 0 0114.75 16H4a1.5 1.5 0 01-1.5-1.5V10z"/></svg>';

      out += `
        <div onclick="toggleProjectFolder('${escapeJsAttr(sub.path)}')" style="padding-left:${pad}px" class="tree-folder-row" title="${escapeAttr(sub.path)}">
          <span class="flex items-center gap-1.5 min-w-0">
            ${chevron}
            ${folderSvg}
            <span class="truncate">${escapeHtml(sub.name)}</span>
          </span>
          <span class="text-[10px] opacity-50 mono shrink-0">${totalInSub}</span>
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

      const iconHtml = f.isMain
        ? '<span class="text-amber-400 text-[11px] leading-none shrink-0" title="File biên dịch chính">★</span>'
        : f.isBinary
          ? '<span class="text-[11px] leading-none shrink-0 opacity-75">🖼</span>'
          : isTex
            ? '<span class="tree-dot-tex" title="File .tex"></span>'
            : '<span class="tree-dot-other"></span>';

      out += `
        <div onclick="selectProjectFile('${escapeJsAttr(f.path)}')" style="padding-left:${pad + 10}px" class="${cls}" title="${escapeAttr(f.path)}">
          <span class="flex items-center gap-1.5 min-w-0">
            ${iconHtml}
            <span class="truncate mono text-[11.5px]">${escapeHtml(baseName)}</span>
          </span>
          <span class="flex items-center gap-1 shrink-0">
            ${!f.isBinary && !f.isMain ? `<button onclick="event.stopPropagation();setMainFile('${escapeJsAttr(f.path)}')" class="opacity-0 group-hover:opacity-100 text-[10px] text-amber-500 hover:underline" title="Đặt làm file main">Main</button>` : ''}
            ${state.projectFiles.length > 1 ? `<button onclick="event.stopPropagation();deleteProjectFile(${idx})" class="opacity-0 group-hover:opacity-100 text-[10px] text-rose-400 hover:underline px-0.5" title="Xóa file">✕</button>` : ''}
          </span>
        </div>`;
    }
    return out;
  };

  el.innerHTML = renderNode(root, 0);
}

export function selectProjectFile(path: string): void {
  const f = state.projectFiles.find((x) => x.path === path);
  if (!f) return;
  if (f.isBinary) {
    alert(`"${f.path}" là file ảnh/nhị phân — sẽ được tự động gửi kèm khi biên dịch PDF.`);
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

export function createNewProjectFile(): void {
  const name = prompt('Nhập tên file nguồn mới (VD: cau_hoi_1.tex hoặc khaibao.sty):', 'data1.tex');
  if (!name || !name.trim()) return;
  const cleanName = name.trim();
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

function collectReferencedProjectFiles(entryFile: ProjectFile, allFiles: ProjectFile[]): ProjectFile[] {
  const byPath = new Map<string, ProjectFile>();
  const byLower = new Map<string, ProjectFile>();
  for (const f of allFiles) {
    byPath.set(f.path, f);
    byLower.set(f.path.toLowerCase(), f);
  }

  const included = new Set<string>();
  const queue: ProjectFile[] = [];

  const addFile = (f: ProjectFile | undefined | null) => {
    if (!f || included.has(f.path)) return;
    included.add(f.path);
    if (!f.isBinary) queue.push(f);
  };

  const resolveRef = (refRaw: string, baseDir: string): ProjectFile | null => {
    const ref = String(refRaw || '').trim().replace(/^\.\//, '');
    if (!ref) return null;
    const candidates: string[] = [];
    if (baseDir) candidates.push(`${baseDir}/${ref}`, `${baseDir}/${ref}.tex`);
    candidates.push(ref, `${ref}.tex`, `${ref}.sty`, `${ref}.cls`);
    for (const ext of ['.png', '.jpg', '.jpeg', '.pdf', '.eps']) {
      if (baseDir) candidates.push(`${baseDir}/${ref}${ext}`);
      candidates.push(`${ref}${ext}`);
    }
    for (const c of candidates) {
      const hit = byPath.get(c) || byLower.get(c.toLowerCase());
      if (hit) return hit;
    }
    return null;
  };

  addFile(entryFile);
  for (const f of allFiles) {
    if (!f.isBinary && /\.(sty|cls|cfg|def|clo)$/i.test(f.path)) addFile(f);
  }

  while (queue.length) {
    const cur = queue.shift()!;
    const dir = cur.path.includes('/') ? cur.path.slice(0, cur.path.lastIndexOf('/')) : '';
    const text = (cur.content || '').replace(/(^|[^\\])%[^\n]*/g, '$1');
    const refRe =
      /\\(?:input|include|subfile|includegraphics|includepdf|bibliography|usepackage)(?:\[[^\]]*\])?\{([^}]+)\}/g;
    let m: RegExpExecArray | null;
    while ((m = refRe.exec(text)) !== null) {
      for (const raw of m[1].split(',')) {
        const found = resolveRef(raw, dir);
        if (found) addFile(found);
      }
    }
  }

  return allFiles.filter((f) => included.has(f.path));
}

function extractLatexErrorSummary(rawErrText: string, httpStatus: number): string {
  let text = String(rawErrText || '');
  try {
    const j = JSON.parse(text) as { logs?: string; error?: string; message?: string };
    if (j.logs) text = j.logs;
    else if (j.error) text = j.error;
    else if (j.message) text = j.message;
  } catch {
    // raw text
  }

  if (httpStatus === 413) {
    return 'Lỗi 413: Dung lượng dự án gửi lên quá lớn. Hãy dùng nút "⚡ Dịch file này" hoặc giảm bớt ảnh nặng.';
  }
  if (httpStatus === 504 || httpStatus === 502 || httpStatus === 524) {
    return `Lỗi ${httpStatus}: Quá thời gian biên dịch (file quá lớn hoặc nhiều hình TikZ). Hãy bấm "⚡ Dịch file này" để dịch riêng từng bài.`;
  }

  const lines = text.split(/\r?\n/);
  const picked: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (
      lines[i].startsWith('!') ||
      /Emergency stop|Fatal error|Undefined control sequence|File .* not found/i.test(lines[i])
    ) {
      picked.push(lines[i]);
      if (lines[i + 1] && lines[i + 1].trim()) picked.push(lines[i + 1]);
      if (picked.length >= 10) break;
    }
  }
  if (picked.length) return `Lỗi LaTeX (${httpStatus}):\n` + picked.join('\n');
  return `Biên dịch thất bại (${httpStatus}): ${text.slice(0, 700)}`;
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

  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Đang dịch...';
  }
  if (btnAct) btnAct.disabled = true;
  if (statusEl) {
    statusEl.className = 'text-xs rounded-lg p-2.5 border bg-indigo-50 border-indigo-200 text-indigo-800';
    statusEl.textContent = activeOnly
      ? `Đang dịch nhanh ${targetFile.path}...`
      : `Đang tối ưu & biên dịch ${targetFile.path}...`;
    statusEl.classList.remove('hidden');
  }

  try {
    let entryContent = targetFile.content;
    let entryPath = targetFile.path;

    if (activeOnly && !/\\documentclass\b/.test(entryContent)) {
      let preamble = String.raw`\documentclass[12pt,a4paper]{article}
\usepackage[utf8]{vietnam}
\usepackage{amsmath,amssymb,mathrsfs}
\usepackage[top=1.5cm,bottom=1.8cm,left=1.5cm,right=1.5cm]{geometry}
\usepackage[loigiai]{ex_test}
\newcommand{\heva}[1]{\left\{\begin{aligned}#1\end{aligned}\right.}
\newcommand{\hoac}[1]{\left[\begin{aligned}#1\end{aligned}\right.}
`;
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

    const neededSolDirs = new Set<string>();
    for (const r of resources) {
      if (typeof r.content !== 'string') continue;
      const solRe = /\\Opensolutionfile\{[^}]+\}\[([^\]/]+)\/[^\]]+\]/g;
      let sm: RegExpExecArray | null;
      while ((sm = solRe.exec(r.content)) !== null) {
        neededSolDirs.add(sm[1].trim());
      }
    }
    for (const d of neededSolDirs) {
      const keepPath = `${d}/.keep`;
      if (!resources.some((r) => r.path === keepPath)) {
        resources.push({ path: keepPath, content: '' });
      }
    }

    const usesExTest = resources.some((r) => typeof r.content === 'string' && /ex_test/.test(r.content));
    const hasExTest = resources.some((r) => typeof r.path === 'string' && /(^|\/)ex_test\.sty$/i.test(r.path));
    if (usesExTest && !hasExTest) {
      const styContent = await getExTestSty();
      resources.push({ path: 'ex_test.sty', content: styContent });
    }

    const payloadStr = JSON.stringify({ compiler: 'pdflatex', resources });
    const sizeKB = Math.round(payloadStr.length / 1024);
    if (statusEl) statusEl.textContent = `Đang biên dịch ${resources.length} file (${sizeKB} KB)...`;

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 90000);

    let res: Response;
    try {
      res = await fetch('https://latex.ytotech.com/builds/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payloadStr,
        signal: controller.signal,
      });
    } finally {
      window.clearTimeout(timeoutId);
    }

    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('application/pdf')) {
      const errText = await res.text();
      throw new Error(extractLatexErrorSummary(errText, res.status));
    }

    const pdfBlob = await res.blob();
    if (lastEditorPdfUrl) URL.revokeObjectURL(lastEditorPdfUrl);
    lastEditorPdfUrl = URL.createObjectURL(pdfBlob);

    placeholder?.classList.add('hidden');
    if (iframe) iframe.src = lastEditorPdfUrl;
    setPreviewMode('pdf');
    if (dlLink) {
      dlLink.href = lastEditorPdfUrl;
      dlLink.download = targetFile.path.replace(/\.tex$/i, '.pdf');
      dlLink.classList.remove('hidden');
    }

    const time = new Date().toLocaleTimeString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    if (meta) meta.textContent = `PDF • ${time}`;
    if (statusEl) {
      statusEl.className = 'text-xs rounded-lg p-2.5 border bg-emerald-50 border-emerald-200 text-emerald-800';
      statusEl.textContent = `✓ Biên dịch xong ${resources.length} file (${sizeKB} KB) lúc ${time}`;
    }
  } catch (err) {
    if (statusEl) {
      statusEl.className =
        'text-xs rounded-lg p-2.5 border bg-rose-50 border-rose-200 text-rose-800 mono whitespace-pre-wrap max-h-40 overflow-auto';
      if (err instanceof DOMException && err.name === 'AbortError') {
        statusEl.textContent =
          '⏱ Hết thời gian chờ (90 giây) do file quá lớn hoặc có quá nhiều hình TikZ. Hãy thử nút "⚡ Dịch file này" để dịch từng phần nhỏ.';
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
