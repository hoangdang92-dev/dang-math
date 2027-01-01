import type { ProjectFile } from '../types';
import { getExTestSty } from '../utils';

export type TexCompiler = 'pdflatex' | 'xelatex' | 'lualatex';
export type CompileBackend = 'auto' | 'online' | 'local';

export const LOCAL_BRIDGE_URL = 'http://127.0.0.1:48123';
export const YTOTECH_URL = 'https://latex.ytotech.com/builds/sync';

const PREF_COMPILER_KEY = 'dangmath_tex_compiler';
const PREF_BACKEND_KEY = 'dangmath_tex_backend';

export function getSavedTexCompiler(): TexCompiler {
  const v = localStorage.getItem(PREF_COMPILER_KEY);
  return v === 'xelatex' || v === 'lualatex' ? v : 'pdflatex';
}

export function saveTexCompiler(c: TexCompiler): void {
  localStorage.setItem(PREF_COMPILER_KEY, c);
}

export function getSavedCompileBackend(): CompileBackend {
  const v = localStorage.getItem(PREF_BACKEND_KEY);
  return v === 'online' || v === 'local' ? v : 'auto';
}

export function saveCompileBackend(b: CompileBackend): void {
  localStorage.setItem(PREF_BACKEND_KEY, b);
}

export interface LocalBridgeStatus {
  ok: boolean;
  tools?: Record<string, boolean>;
}

export async function checkLocalBridge(timeoutMs = 350): Promise<LocalBridgeStatus> {
  const ctrl = new AbortController();
  const tid = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${LOCAL_BRIDGE_URL}/health`, { signal: ctrl.signal });
    if (!res.ok) return { ok: false };
    const data = (await res.json()) as { ok?: boolean; tools?: Record<string, boolean> };
    return { ok: !!data.ok, tools: data.tools };
  } catch {
    return { ok: false };
  } finally {
    window.clearTimeout(tid);
  }
}

/**
 * Full Vietnamese Math + TikZ fallback preamble used for Exam PDF compilation & quick-compile mode.
 * Uses \providecommand for \heva/\hoac so it never clashes with existing macros.
 */
export function buildFullMathPreamble(exTestOption = 'loigiai'): string {
  return String.raw`\documentclass[12pt,a4paper]{article}
\usepackage[utf8]{vietnam}
\usepackage[top=1.5cm,bottom=1.8cm,left=1.5cm,right=1.5cm]{geometry}
\usepackage{amsmath,amssymb,amsfonts,mathrsfs,mathtools}
\usepackage[dvipsnames,svgnames,table]{xcolor}
\usepackage{graphicx}
\usepackage{tikz}
\usepackage{tkz-tab}
\usepackage{tkz-euclide}
\usepackage{pgfplots}
\pgfplotsset{compat=1.18}
\usetikzlibrary{calc,angles,quotes,intersections,patterns,arrows.meta,positioning,backgrounds,shapes.geometric}
\usepackage[${exTestOption}]{ex_test}
\providecommand{\heva}[1]{\left\{\begin{aligned}#1\end{aligned}\right.}
\providecommand{\hoac}[1]{\left[\begin{aligned}#1\end{aligned}\right.}
`;
}

/**
 * Normalize relative POSIX paths including `.` and `..`.
 */
export function normalizeRelPath(raw: string): string {
  const parts = String(raw || '')
    .trim()
    .replace(/\\/g, '/')
    .split('/');
  const out: string[] = [];
  for (const p of parts) {
    if (!p || p === '.') continue;
    if (p === '..') out.pop();
    else out.push(p);
  }
  return out.join('/');
}

/**
 * Collect only referenced project files (with proper `../` and `\graphicspath` resolution)
 * to keep payload small and compilation fast.
 */
export function collectReferencedProjectFiles(
  entryFile: ProjectFile,
  allFiles: ProjectFile[]
): ProjectFile[] {
  const byPath = new Map<string, ProjectFile>();
  const byLower = new Map<string, ProjectFile>();
  for (const f of allFiles) {
    const norm = normalizeRelPath(f.path);
    byPath.set(norm, f);
    byLower.set(norm.toLowerCase(), f);
  }

  // Extract \graphicspath{{dir1/}{dir2/}}
  const graphicsPaths: string[] = [''];
  for (const f of allFiles) {
    if (f.isBinary) continue;
    const stripped = (f.content || '').replace(/(^|[^\\])%[^\n]*/g, '$1');
    const gpRe = /\\graphicspath\s*\{([\s\S]*?)\}\s*(?=\n|\\|$)/g;
    let gm: RegExpExecArray | null;
    while ((gm = gpRe.exec(stripped)) !== null) {
      const innerRe = /\{([^}]+)\}/g;
      let im: RegExpExecArray | null;
      while ((im = innerRe.exec(gm[1])) !== null) {
        const cleaned = normalizeRelPath(im[1]);
        if (cleaned && !graphicsPaths.includes(cleaned)) graphicsPaths.push(cleaned);
      }
    }
  }

  const included = new Set<string>();
  const queue: ProjectFile[] = [];

  const addFile = (f: ProjectFile | undefined | null) => {
    if (!f || included.has(f.path)) return;
    included.add(f.path);
    if (!f.isBinary) queue.push(f);
  };

  const resolveRef = (refRaw: string, baseDir: string): ProjectFile | null => {
    const ref = String(refRaw || '')
      .trim()
      .replace(/^["']|["']$/g, '')
      .replace(/\\/g, '/');
    if (!ref) return null;

    const searchDirs = baseDir ? [baseDir, ...graphicsPaths] : graphicsPaths;
    const candidates: string[] = [];

    for (const d of searchDirs) {
      const base = d ? `${d}/${ref}` : ref;
      candidates.push(base, `${base}.tex`, `${base}.sty`, `${base}.cls`, `${base}.def`, `${base}.cfg`, `${base}.clo`);
      for (const ext of ['.png', '.jpg', '.jpeg', '.pdf', '.eps']) {
        candidates.push(`${base}${ext}`);
      }
    }

    for (const c of candidates) {
      const norm = normalizeRelPath(c);
      const hit = byPath.get(norm) || byLower.get(norm.toLowerCase());
      if (hit) return hit;
    }
    return null;
  };

  addFile(entryFile);

  while (queue.length) {
    const cur = queue.shift()!;
    const normCur = normalizeRelPath(cur.path);
    const dir = normCur.includes('/') ? normCur.slice(0, normCur.lastIndexOf('/')) : '';
    const text = (cur.content || '').replace(/(^|[^\\])%[^\n]*/g, '$1');
    const refRe =
      /\\(?:input|include|subfile|Import|subimport|includegraphics|includepdf|bibliography|addbibresource|usepackage|RequirePackage|documentclass)(?:\[[^\]]*\])?(?:\{([^}]+)\})/g;
    let m: RegExpExecArray | null;
    while ((m = refRe.exec(text)) !== null) {
      for (const raw of m[1].split(',')) {
        const found = resolveRef(raw, dir);
        if (found) addFile(found);
      }
    }
    // Also handle two-argument \Import{dir}{file} / \subimport{dir}{file}
    const imp2Re = /\\(?:Import|subimport)\s*\{([^}]+)\}\s*\{([^}]+)\}/g;
    while ((m = imp2Re.exec(text)) !== null) {
      const found = resolveRef(`${m[1].trim()}/${m[2].trim()}`, dir);
      if (found) addFile(found);
    }
  }

  return allFiles.filter((f) => included.has(f.path));
}

export interface CompileWarning {
  text: string;
}

/**
 * Detect common causes of TikZ inaccuracies or compile failures before sending to remote/local TeX.
 */
export function detectLatexDiagnostics(
  resources: Array<{ path?: string; content?: string }>,
  compiler: TexCompiler,
  isLocal: boolean
): CompileWarning[] {
  const warnings: CompileWarning[] = [];
  const allText = resources
    .map((r) => (typeof r.content === 'string' ? r.content.replace(/(^|[^\\])%[^\n]*/g, '$1') : ''))
    .join('\n');

  if (compiler === 'pdflatex' && /\\usepackage(?:\[[^\]]*\])?\{[^}]*(?:fontspec|unicode-math)/.test(allText)) {
    warnings.push({
      text: 'Tài liệu dùng gói fontspec/unicode-math — hãy đổi trình biên dịch sang xelatex hoặc lualatex.',
    });
  }
  if (compiler === 'pdflatex' && /\\usepackage(?:\[[^\]]*\])?\{[^}]*pstricks|pst-/.test(allText)) {
    warnings.push({
      text: 'Tài liệu có PSTricks (pst-...) — pdflatex không vẽ đúng PSTricks. Hãy đổi sang xelatex hoặc dùng Máy cục bộ.',
    });
  }
  if (!isLocal && /gnuplot|\\write18|shell-escape/.test(allText)) {
    warnings.push({
      text: 'Code TikZ dùng gnuplot / shell-escape — máy chủ online bị khóa quyền này nên đồ thị sẽ lỗi/sai. Nên dùng Local TeX Bridge.',
    });
  }
  if (/\\begin\{axis\}|\\usepackage(?:\[[^\]]*\])?\{pgfplots\}/.test(allText) && !/\\pgfplotsset\s*\{[^}]*compat\s*=/.test(allText)) {
    warnings.push({
      text: 'Thiếu \\pgfplotsset{compat=1.18} — vị trí nhãn trục/tỉ lệ TikZ có thể lệch so với bản cũ.',
    });
  }
  return warnings;
}

export interface ParsedLatexError {
  file?: string;
  line?: number;
  message: string;
}

/**
 * Parse TeX log output into structured errors with file names and line numbers for click-to-jump.
 */
export function parseLatexErrors(rawErrText: string, httpStatus: number): {
  summary: string;
  items: ParsedLatexError[];
} {
  let text = String(rawErrText || '');
  try {
    const j = JSON.parse(text) as { logs?: string; error?: string; message?: string };
    if (j.logs) text = j.logs;
    else if (j.error) text = j.error;
    else if (j.message) text = j.message;
  } catch {
    // raw text
  }

  if (httpStatus === 429) {
    return {
      summary:
        '⚠ Máy chủ biên dịch miễn phí (latex.ytotech.com) đang giới hạn tốc độ (HTTP 429 — Too Many Requests). Hãy chờ 10–15 giây, tắt "Tự dịch", hoặc bật Local TeX Bridge (chạy trực tiếp bằng TeX Live / MiKTeX trên máy bạn — nhanh gấp 10 lần và không bao giờ bị 429).',
      items: [],
    };
  }
  if (httpStatus === 413) {
    return {
      summary:
        'Lỗi 413: Dung lượng dự án gửi lên quá lớn. Hãy dùng nút "⚡ Dịch file này" hoặc dùng Local TeX Bridge.',
      items: [],
    };
  }
  if (httpStatus === 504 || httpStatus === 502 || httpStatus === 524) {
    return {
      summary: `Lỗi ${httpStatus}: Quá thời gian biên dịch (nhiều hình TikZ hoặc file dài). Hãy dùng "⚡ Dịch file này" hoặc Local TeX Bridge.`,
      items: [],
    };
  }

  const lines = text.split(/\r?\n/);
  const items: ParsedLatexError[] = [];
  let currentFile: string | undefined;

  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];

    // Track file-line-error style: ./data/bai1.tex:42: Undefined control sequence.
    const fle = ln.match(/^\.?\/?([^\s:]+\.(?:tex|sty|cls)):(\d+):\s*(.+)$/);
    if (fle) {
      items.push({ file: fle[1], line: Number(fle[2]), message: fle[3].trim() });
      if (items.length >= 12) break;
      continue;
    }

    // Track roughly active file from "(./path/file.tex"
    const fileOpen = ln.match(/\(\.?\/?([^\s()]+\.tex)\b/);
    if (fileOpen) currentFile = fileOpen[1];

    if (ln.startsWith('!') || /Emergency stop|Fatal error|Undefined control sequence|File .* not found/i.test(ln)) {
      let lineNum: number | undefined;
      let detail = ln.trim();
      for (let j = i + 1; j < Math.min(lines.length, i + 5); j++) {
        const lm = lines[j].match(/^l\.(\d+)\s*(.*)$/);
        if (lm) {
          lineNum = Number(lm[1]);
          if (lm[2]) detail += `  →  ${lm[2].trim().slice(0, 70)}`;
          break;
        }
      }
      items.push({ file: currentFile, line: lineNum, message: detail });
      if (items.length >= 12) break;
    }
  }

  if (items.length) {
    return {
      summary: `Phát hiện ${items.length} lỗi LaTeX (bấm vào từng lỗi để nhảy đúng dòng):`,
      items,
    };
  }
  return {
    summary: `Biên dịch thất bại (${httpStatus}): ${text.slice(0, 700)}`,
    items: [],
  };
}

export interface CompileRequest {
  compiler: TexCompiler;
  backend: CompileBackend;
  projectKey: string;
  resources: Array<Record<string, unknown>>;
  timeoutMs?: number;
}

export interface CompileResult {
  pdfBlob: Blob;
  usedBackend: 'local' | 'online';
  elapsedSec: number;
  warnings: CompileWarning[];
}

export class LatexCompileError extends Error {
  status: number;
  parsed: { summary: string; items: ParsedLatexError[] };
  warnings: CompileWarning[];
  constructor(
    status: number,
    rawText: string,
    warnings: CompileWarning[]
  ) {
    const parsed = parseLatexErrors(rawText, status);
    super(parsed.summary);
    this.status = status;
    this.parsed = parsed;
    this.warnings = warnings;
  }
}

export async function runLatexCompile(req: CompileRequest): Promise<CompileResult> {
  const t0 = performance.now();

  // Decide backend
  let useLocal = false;
  if (req.backend === 'local') {
    const st = await checkLocalBridge(600);
    if (!st.ok) {
      throw new Error(
        'Chưa kết nối được Local TeX Bridge (http://127.0.0.1:48123). Hãy chạy lệnh "python local_tex_bridge.py" trên máy hoặc đổi sang "Tự động / Online".'
      );
    }
    useLocal = true;
  } else if (req.backend === 'auto') {
    const st = await checkLocalBridge(300);
    useLocal = st.ok;
  }

  const warnings = detectLatexDiagnostics(
    req.resources as Array<{ path?: string; content?: string }>,
    req.compiler,
    useLocal
  );

  // Skip bibtex/biber pass unless project actually references a bibliography
  const needsBib = req.resources.some(
    (r) =>
      (typeof r.path === 'string' && /\.bib$/i.test(r.path)) ||
      (typeof r.content === 'string' && /\\(?:bibliography|addbibresource)\s*\{/.test(r.content))
  );

  // Ensure solution directories exist for \Opensolutionfile{...}[dir/...]
  const resources = [...req.resources];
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

  // Bundle local ex_test.sty if referenced and not already present
  const usesExTest = resources.some(
    (r) => typeof r.content === 'string' && /ex_test/.test(r.content)
  );
  const hasExTest = resources.some(
    (r) => typeof r.path === 'string' && /(^|\/)ex_test\.sty$/i.test(r.path)
  );
  if (usesExTest && !hasExTest) {
    const styContent = await getExTestSty();
    resources.push({ path: 'ex_test.sty', content: styContent });
  }

  const endpoint = useLocal ? `${LOCAL_BRIDGE_URL}/compile` : YTOTECH_URL;
  const payload = JSON.stringify({
    compiler: req.compiler,
    projectKey: req.projectKey,
    resources,
    options: {
      compiler: {
        bibliography: needsBib,
      },
    },
  });

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), req.timeoutMs ?? (useLocal ? 180000 : 90000));

  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      signal: controller.signal,
    });
  } finally {
    window.clearTimeout(timeoutId);
  }

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok || !contentType.includes('application/pdf')) {
    const errText = await res.text();
    throw new LatexCompileError(res.status, errText, warnings);
  }

  const pdfBlob = await res.blob();
  const elapsedSec = Math.round((performance.now() - t0) / 100) / 10;
  return { pdfBlob, usedBackend: useLocal ? 'local' : 'online', elapsedSec, warnings };
}

const tikzSvgCache = new Map<string, string>();

export function hashTikzCode(tikz: string): string {
  let h = 2166136261;
  for (let i = 0; i < tikz.length; i++) {
    h ^= tikz.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return 'tkz_' + (h >>> 0).toString(36) + '_' + tikz.length.toString(36);
}

export function getCachedTikzSvg(hash: string): string | undefined {
  return tikzSvgCache.get(hash);
}

/**
 * Render a single `\begin{tikzpicture}...\end{tikzpicture}` snippet into a data-URI SVG
 * via Local TeX Bridge v1.1 (exact TeX Live / MiKTeX output, cached in memory + on disk).
 */
export async function renderTikzSvgViaBridge(
  tikzCode: string,
  compiler?: TexCompiler
): Promise<{ dataUri: string; cached: boolean }> {
  const hash = hashTikzCode(tikzCode);
  const existing = tikzSvgCache.get(hash);
  if (existing) return { dataUri: existing, cached: true };

  const activeCompiler = compiler || getSavedTexCompiler();
  const ctrl = new AbortController();
  const tid = window.setTimeout(() => ctrl.abort(), 45000);
  try {
    const res = await fetch(`${LOCAL_BRIDGE_URL}/render-tikz`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tikz: tikzCode, compiler: activeCompiler }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const j = (await res.json()) as { error?: string; logs?: string };
        msg = j.error || msg;
        if (j.logs) msg += ' — ' + j.logs.slice(-260).replace(/\s+/g, ' ');
      } catch {
        // ignore JSON parse failure
      }
      throw new Error(msg);
    }
    const svgText = await res.text();
    const b64 = btoa(unescape(encodeURIComponent(svgText)));
    const dataUri = `data:image/svg+xml;base64,${b64}`;
    tikzSvgCache.set(hash, dataUri);
    return { dataUri, cached: res.headers.get('X-Tikz-Cache') === 'hit' };
  } finally {
    window.clearTimeout(tid);
  }
}

