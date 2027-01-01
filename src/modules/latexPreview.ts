import renderMathInElement from 'katex/dist/contrib/auto-render.mjs';
import { escapeHtml } from '../utils';
import { getCachedTikzSvg, hashTikzCode, renderTikzSvgViaBridge } from './latexCompiler';

export let liveFontSize = 15;

const tikzRegistry = new Map<string, string>();

function buildTikzPlaceholderHtml(rawTikz: string, extraCls = '', syncAttrs = ''): string {
  const hash = hashTikzCode(rawTikz);
  tikzRegistry.set(hash, rawTikz);
  const cached = getCachedTikzSvg(hash);
  if (cached) {
    return `<div class="live-tikz-svg-wrap ${extraCls}" data-tikz-hash="${hash}" ${syncAttrs}><img src="${cached}" alt="Hình TikZ" class="max-w-full h-auto mx-auto block" /></div>`;
  }
  return `<div class="live-tikz-box ${extraCls}" data-tikz-hash="${hash}" ${syncAttrs}><span>📐 <b>Hình vẽ TikZ / Bảng biến thiên</b> — Bấm <b>F5</b> (PDF) hoặc</span> <button type="button" onclick="event.stopPropagation(); renderTikzByHash('${hash}', event)" class="ml-1 px-2 py-0.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-[10.5px] font-semibold">Dựng SVG (Bridge)</button></div>`;
}

export async function renderTikzByHash(hash: string, ev?: Event): Promise<void> {
  ev?.stopPropagation();
  const code = tikzRegistry.get(hash);
  if (!code) return;
  const targets = Array.from(document.querySelectorAll<HTMLElement>(`[data-tikz-hash="${hash}"]`));
  targets.forEach((el) => {
    const btn = el.querySelector('button');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Đang dựng...';
    }
  });
  try {
    const { dataUri } = await renderTikzSvgViaBridge(code);
    targets.forEach((el) => {
      el.className = 'live-tikz-svg-wrap';
      el.innerHTML = `<img src="${dataUri}" alt="Hình TikZ" class="max-w-full h-auto mx-auto block" />`;
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    targets.forEach((el) => {
      const btn = el.querySelector('button');
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Thử lại (Bridge)';
      }
      let errNode = el.querySelector('.tikz-inline-err') as HTMLElement | null;
      if (!errNode) {
        errNode = document.createElement('div');
        errNode.className = 'tikz-inline-err text-[10.5px] text-rose-600 mt-1';
        el.appendChild(errNode);
      }
      errNode.textContent =
        /Failed to fetch|NetworkError|aborted/i.test(msg)
          ? 'Chưa bật Local TeX Bridge (bấm nút Bridge trên thanh công cụ để tải local_tex_bridge.py v1.1).'
          : `Lỗi dựng SVG: ${msg}`;
    });
  }
}

export async function renderAllVisibleTikz(): Promise<void> {
  const paper = document.getElementById('editor-live-paper');
  if (!paper) return;
  const boxes = Array.from(paper.querySelectorAll<HTMLElement>('.live-tikz-box[data-tikz-hash]'));
  for (const box of boxes) {
    const h = box.getAttribute('data-tikz-hash');
    if (h) await renderTikzByHash(h);
  }
}

const KATEX_DELIMITERS = [
  { left: '$$', right: '$$', display: true },
  { left: '\\[', right: '\\]', display: true },
  { left: '$', right: '$', display: false },
  { left: '\\(', right: '\\)', display: false },
];

export function renderMath(el: HTMLElement): void {
  try {
    renderMathInElement(el, {
      delimiters: KATEX_DELIMITERS,
      throwOnError: false,
    });
  } catch {
    // Keep rendering graceful even if malformed TeX is entered while typing
  }
}

export function extractBraceGroup(str: string, startIdx: number): { content: string; end: number } | null {
  if (str[startIdx] !== '{') return null;
  let depth = 0;
  for (let i = startIdx; i < str.length; i++) {
    if (str[i] === '{' && str[i - 1] !== '\\') depth++;
    else if (str[i] === '}' && str[i - 1] !== '\\') {
      depth--;
      if (depth === 0) return { content: str.slice(startIdx + 1, i), end: i + 1 };
    }
  }
  return null;
}

/**
 * Replace macros like `\heva{...}` or `\hoac{...}` using balanced brace matching
 * so nested groups such as `\dfrac{\pi}{4}` inside the argument never get truncated!
 */
function replaceMacroWithBalancedBrace(
  str: string,
  macroName: string,
  transform: (inner: string) => string
): string {
  const re = new RegExp(`\\\\${macroName}(?![a-zA-Z])\\s*\\{`, 'g');
  let out = '';
  let lastIdx = 0;
  let m: RegExpExecArray | null;

  while ((m = re.exec(str)) !== null) {
    const braceStart = m.index + m[0].length - 1;
    const grp = extractBraceGroup(str, braceStart);
    if (!grp) continue;
    // Recursively process nested occurrences inside the argument
    const innerProcessed = replaceMacroWithBalancedBrace(grp.content, macroName, transform);
    out += str.slice(lastIdx, m.index) + transform(innerProcessed);
    lastIdx = grp.end;
    re.lastIndex = grp.end;
  }

  return out + str.slice(lastIdx);
}

/**
 * Split a LaTeX tabular body into rows (`\\`) and cells (`&`),
 * respecting nested braces and math blocks.
 */
function splitOutsideBraces(str: string, delim: '\\\\' | '&'): string[] {
  const parts: string[] = [];
  let buf = '';
  let depth = 0;
  let inMath = false;

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    const prev = i > 0 ? str[i - 1] : '';

    if (ch === '$' && prev !== '\\') {
      inMath = !inMath;
      buf += ch;
      continue;
    }
    if (ch === '{' && prev !== '\\') depth++;
    else if (ch === '}' && prev !== '\\' && depth > 0) depth--;

    if (depth === 0 && !inMath) {
      if (delim === '\\\\' && ch === '\\' && str[i + 1] === '\\') {
        parts.push(buf);
        buf = '';
        i++; // skip second backslash
        // Skip optional vertical spacing like [4pt]
        if (str[i + 1] === '[') {
          const endBr = str.indexOf(']', i + 2);
          if (endBr !== -1) i = endBr;
        }
        continue;
      }
      if (delim === '&' && ch === '&' && prev !== '\\') {
        parts.push(buf);
        buf = '';
        continue;
      }
    }
    buf += ch;
  }
  parts.push(buf);
  return parts;
}

/**
 * Render a LaTeX `\begin{tabular}{colspec}...\end{tabular}` block into a clean HTML table.
 */
function renderTabularHtml(
  colSpecRaw: string,
  bodyRaw: string,
  formatCell: (cell: string) => string
): string {
  // Parse simple column alignments (`l`, `c`, `r`, `p{...}`, `m{...}`, `|`)
  const alignList: Array<'left' | 'center' | 'right'> = [];
  let hasOuterBorder = colSpecRaw.includes('|');
  for (let i = 0; i < colSpecRaw.length; i++) {
    const c = colSpecRaw[i];
    if (c === 'l') alignList.push('left');
    else if (c === 'c') alignList.push('center');
    else if (c === 'r') alignList.push('right');
    else if ((c === 'p' || c === 'm' || c === 'b') && colSpecRaw[i + 1] === '{') {
      alignList.push('left');
      const g = extractBraceGroup(colSpecRaw, i + 1);
      if (g) i = g.end - 1;
    }
  }

  const rawRows = splitOutsideBraces(bodyRaw, '\\\\');
  const rowsHtml: string[] = [];

  for (const r of rawRows) {
    let cleaned = r.replace(/\\hline\b|\\toprule\b|\\midrule\b|\\bottomrule\b|\\cline\{[^}]*\}/g, '').trim();
    if (!cleaned) continue;
    const rawCells = splitOutsideBraces(cleaned, '&');
    const tds = rawCells
      .map((cellRaw, cIdx) => {
        let cell = cellRaw.trim();
        let colspanAttr = '';
        const mcMatch = cell.match(/^\\multicolumn\{(\d+)\}\{[^}]*\}\{/);
        if (mcMatch) {
          const span = Math.max(1, parseInt(mcMatch[1], 10) || 1);
          colspanAttr = ` colspan="${span}"`;
          const grp = extractBraceGroup(cell, mcMatch[0].length - 1);
          if (grp) cell = grp.content.trim();
        }
        const align = alignList[cIdx] || 'center';
        const borderCls = hasOuterBorder ? 'border border-slate-400' : 'border-y border-slate-300';
        return `<td${colspanAttr} class="${borderCls} px-2 py-1" style="text-align:${align}">${formatCell(cell)}</td>`;
      })
      .join('');
    rowsHtml.push(`<tr>${tds}</tr>`);
  }

  if (!rowsHtml.length) return '';
  return `<div class="live-table-wrap"><table class="live-table"><tbody>${rowsHtml.join('')}</tbody></table></div>`;
}

function getListStyle(optRaw: string): 'disc' | 'decimal' | 'lower-alpha' | 'upper-alpha' | 'lower-roman' {
  const opt = optRaw.trim();
  if (!opt) return 'decimal';
  if (/\\alph\*|(^|[^a-zA-Z])a\)|\(a\)|a\./.test(opt)) return 'lower-alpha';
  if (/\\Alph\*|(^|[^a-zA-Z])A\)|\(A\)|A\./.test(opt)) return 'upper-alpha';
  if (/\\roman\*|(^|[^a-zA-Z])i\)|\(i\)|i\./.test(opt)) return 'lower-roman';
  return 'decimal';
}

function renderListHtml(
  kind: 'itemize' | 'enumerate',
  optRaw: string,
  innerRaw: string,
  formatText: (chunk: string) => string
): string {
  // Split on \item outside nested braces
  const itemParts = innerRaw.split(/\\item\b/);
  const items: string[] = [];

  for (let i = 1; i < itemParts.length; i++) {
    let seg = itemParts[i].trim();
    if (!seg) continue;

    // Handle optional custom item label like \item[a)] or \item[(1)]
    let customLabel = '';
    if (seg.startsWith('[')) {
      const closeIdx = seg.indexOf(']');
      if (closeIdx !== -1) {
        customLabel = seg.slice(1, closeIdx).trim();
        seg = seg.slice(closeIdx + 1).trim();
      }
    }

    if (customLabel) {
      items.push(
        `<li class="list-none -ml-4 flex items-baseline gap-1.5"><span class="font-semibold shrink-0">${escapeHtml(customLabel)}</span><span>${formatText(seg)}</span></li>`
      );
    } else {
      items.push(`<li>${formatText(seg)}</li>`);
    }
  }

  if (!items.length) return '';
  if (kind === 'itemize') {
    return `<ul class="list-disc pl-6 my-1.5 space-y-1">${items.join('')}</ul>`;
  }
  const styleType = getListStyle(optRaw);
  const clsMap: Record<string, string> = {
    decimal: 'list-decimal',
    'lower-alpha': 'list-[lower-alpha]',
    'upper-alpha': 'list-[upper-alpha]',
    'lower-roman': 'list-[lower-roman]',
    disc: 'list-disc',
  };
  return `<ol class="${clsMap[styleType] || 'list-decimal'} pl-6 my-1.5 space-y-1">${items.join('')}</ol>`;
}

function countLinesUpTo(str: string, idx: number): number {
  let lines = 1;
  for (let i = 0; i < idx && i < str.length; i++) {
    if (str.charCodeAt(i) === 10) lines++;
  }
  return lines;
}

/**
 * Safely format inline LaTeX to HTML while escaping raw HTML characters (`<`, `>`, `&`)
 * so math expressions like `$x < 2$ và $y > 3$` render safely without XSS or tag swallowing.
 * Supports:
 * - Nested `\heva{...}` & `\hoac{...}` (via balanced brace matching!)
 * - `\begin{tabular}...\end{tabular}` & nested `\begin{center}...\end{center}`
 * - `\begin{enumerate}[a)]`, `\begin{itemize}`, `\item[label]`
 * - Inline `\\` linebreaks OUTSIDE math mode without touching `\\` inside math!
 */
export function formatInlineLatex(raw: string): string {
  // 1. Strip unescaped % comments first
  let s = raw.replace(/(^|[^\\])%[^\n]*/g, '$1');

  // 2. Expand custom Vietnamese macros `\heva{...}` and `\hoac{...}` using BALANCED BRACES!
  s = replaceMacroWithBalancedBrace(s, 'heva', (inner) => `\\left\\{\\begin{aligned}${inner}\\end{aligned}\\right.`);
  s = replaceMacroWithBalancedBrace(s, 'hoac', (inner) => `\\left[\\begin{aligned}${inner}\\end{aligned}\\right.`);

  // 3. Stash rich structural HTML blocks generated from RAW LaTeX before escaping
  const htmlTags: string[] = [];
  const stash = (html: string): string => {
    const key = `\x00H${htmlTags.length}\x00`;
    htmlTags.push(html);
    return key;
  };

  // TikZ placeholder (supports cached inline SVG via Local TeX Bridge)
  s = s.replace(/\\begin\{tikzpicture\}(?:\[[^\]]*\])?[\s\S]*?\\end\{tikzpicture\}/g, (match) =>
    stash(buildTikzPlaceholderHtml(match))
  );

  // Nested \begin{center}...\end{center} inside questions/solutions
  s = s.replace(/\\begin\{center\}([\s\S]*?)\\end\{center\}/g, (_, inner: string) =>
    stash(`<div class="my-2 text-center">${formatInlineLatex(inner)}</div>`)
  );

  // \begin{tabular}[pos]{colspec}...\end{tabular}
  s = s.replace(
    /\\begin\{tabular\}(?:\[[^\]]*\])?\{([^}]*)\}([\s\S]*?)\\end\{tabular\}/g,
    (_, colSpec: string, body: string) => stash(renderTabularHtml(colSpec, body, formatInlineLatex))
  );

  // \begin{enumerate}[opt]...\end{enumerate} and \begin{itemize}[opt]...\end{itemize}
  s = s.replace(
    /\\begin\{(enumerate|itemize)\}(?:\[([^\]]*)\])?([\s\S]*?)\\end\{\1\}/g,
    (_, kind: 'enumerate' | 'itemize', opt: string | undefined, inner: string) =>
      stash(renderListHtml(kind, opt || '', inner, formatInlineLatex))
  );

  // \begin{immini}[opt]{left}{right}
  s = s.replace(
    /\\begin\{immini\}(?:\[[^\]]*\])?\{([\s\S]*?)\}\{([\s\S]*?)\}/g,
    (_, left: string, right: string) =>
      stash(
        `<div class="grid grid-cols-1 md:grid-cols-3 gap-3 items-start my-1"><div class="md:col-span-2">${formatInlineLatex(left)}</div><div>${formatInlineLatex(right)}</div></div>`
      )
  );

  // 4. Protect math segments (`$$...$$`, `\[...\]`, `$...$`, `\(...\)`) while processing text outside math!
  const mathSegs: string[] = [];
  const stashMath = (m: string): string => {
    const key = `\x00M${mathSegs.length}\x00`;
    mathSegs.push(escapeHtml(m));
    return key;
  };
  s = s.replace(/\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|(?<!\\)\$[^$]+?(?<!\\)\$/g, stashMath);

  // 5. Escape raw HTML outside math mode
  s = escapeHtml(s);

  // 6. Text formatting commands (safe balanced replacement outside math)
  s = replaceMacroWithBalancedBrace(s, 'textbf', (t) => stash(`<b>${t}</b>`));
  s = replaceMacroWithBalancedBrace(s, 'textit', (t) => stash(`<i>${t}</i>`));
  s = replaceMacroWithBalancedBrace(s, 'emph', (t) => stash(`<i>${t}</i>`));
  s = replaceMacroWithBalancedBrace(s, 'underline', (t) => stash(`<u>${t}</u>`));

  // 7. Convert LaTeX `\\` linebreaks OUTSIDE math mode into <br/> (handles both inline `.\\ Vì` and EOL!)
  s = s.replace(/\\\\(?:\[[^\]]*\])?/g, () => stash('<br/>'));
  s = s.replace(/\\(?:newline|par)\b/g, () => stash('<br/>'));

  // 8. Strip common layout/font commands & stray wrapping braces like `{\Large\bfseries TITLE}`
  s = s.replace(
    /\\(?:Large|large|LARGE|huge|Huge|bfseries|itshape|mdseries|normalfont|centering|newpage|clearpage|noindent|medskip|smallskip|bigskip|hfill|quad|qquad)\b/g,
    ' '
  );
  s = s.replace(/\\Opensolutionfile[^\n]*|\\Closesolutionfile[^\n]*|\\input\{[^}]*\}|\\include\{[^}]*\}/g, '');
  s = s.replace(/^\s*\{([^{}$\\]+)\}\s*$/gm, '$1');
  s = s.replace(/\{\s*([^${}\\]+?)\s*\}/g, (full, inner: string, offset: number, whole: string) => {
    const prev = offset > 0 ? whole[offset - 1] : '';
    if (prev && /[a-zA-Z\\}]/.test(prev)) return full;
    return inner;
  });

  // 9. Restore trusted HTML tags first (so nested \x00M inside \textbf{...} gets expanded), then math segments
  for (let pass = 0; pass < 3 && s.includes('\x00H'); pass++) {
    s = s.replace(/\x00H(\d+)\x00/g, (_, idx: string) => htmlTags[Number(idx)] ?? '');
  }
  s = s.replace(/\x00M(\d+)\x00/g, (_, idx: string) => mathSegs[Number(idx)] ?? '');
  return s;
}

export function latexToLiveHtml(raw: string, includeHeader = true, startNum = 0): string {
  const fullStr = String(raw || '');
  let workStr = fullStr;
  let baseOffset = 0;

  const bdMatch = fullStr.match(/\\begin\{document\}([\s\S]*?)\\end\{document\}/);
  if (bdMatch && bdMatch.index !== undefined) {
    baseOffset = bdMatch.index + '\\begin{document}'.length;
    workStr = bdMatch[1];
  }

  const blockRegex =
    /\\begin\{(ex|bt|vd|cau)\}(?:\[([^\]]*)\])?([\s\S]*?)\\end\{\1\}|\\section\*?\{([^}]*)\}|\\subsection\*?\{([^}]*)\}|\\begin\{center\}([\s\S]*?)\\end\{center\}|\\begin\{tikzpicture\}(?:\[[^\]]*\])?[\s\S]*?\\end\{tikzpicture\}/g;

  const outParts: string[] = [];
  let lastIdx = 0;
  let qNum = startNum;
  let m: RegExpExecArray | null;

  const emitLooseText = (chunk: string, chunkStartOffset: number) => {
    const cleanCheck = chunk.replace(/(^|[^\\])%[^\n]*/g, '$1').trim();
    if (!cleanCheck) return;
    const paraRe = /[^\n]+(?:\n(?!\s*\n)[^\n]+)*/g;
    let pm: RegExpExecArray | null;
    while ((pm = paraRe.exec(chunk)) !== null) {
      const rawPara = pm[0];
      const formatted = formatInlineLatex(rawPara).trim();
      if (!formatted) continue;
      const sLine = countLinesUpTo(fullStr, baseOffset + chunkStartOffset + pm.index);
      const eLine = countLinesUpTo(fullStr, baseOffset + chunkStartOffset + pm.index + rawPara.length);
      const syncAttrs = includeHeader
        ? `class="sync-block my-1.5 px-1" data-line-start="${sLine}" data-line-end="${eLine}" onclick="jumpEditorToLine(${sLine}, ${eLine}, event)"`
        : 'class="my-1.5"';
      outParts.push(`<div ${syncAttrs}>${formatted.replace(/\n/g, '<br/>')}</div>`);
    }
  };

  while ((m = blockRegex.exec(workStr)) !== null) {
    if (m.index > lastIdx) {
      emitLooseText(workStr.slice(lastIdx, m.index), lastIdx);
    }
    const absStart = baseOffset + m.index;
    const absEnd = baseOffset + m.index + m[0].length;
    const sLine = countLinesUpTo(fullStr, absStart);
    const eLine = countLinesUpTo(fullStr, absEnd);
    const syncClick = includeHeader
      ? `data-line-start="${sLine}" data-line-end="${eLine}" onclick="jumpEditorToLine(${sLine}, ${eLine}, event)"`
      : '';

    if (m[1]) {
      qNum++;
      const env = m[1];
      const optTitle = m[2] || '';
      const rawInner = m[3] || '';
      const innerAbsStart = absStart + m[0].indexOf(rawInner);

      let bodyPart = rawInner;
      let lgHtml = '';
      const lgIdx = rawInner.indexOf('\\loigiai');
      if (lgIdx !== -1) {
        const braceStart = rawInner.indexOf('{', lgIdx);
        const grp = braceStart !== -1 ? extractBraceGroup(rawInner, braceStart) : null;
        if (grp) {
          const lgStartLine = countLinesUpTo(fullStr, innerAbsStart + lgIdx);
          const lgEndLine = countLinesUpTo(fullStr, innerAbsStart + grp.end);
          const lgSync = includeHeader
            ? `data-line-start="${lgStartLine}" data-line-end="${lgEndLine}" onclick="event.stopPropagation(); jumpEditorToLine(${lgStartLine}, ${lgEndLine}, event)"`
            : '';
          const lgBody = formatInlineLatex(grp.content).trim().replace(/\n{2,}/g, '<br/>');
          lgHtml = `<div class="live-loigiai ${includeHeader ? 'sync-subblock' : ''}" ${lgSync}><div class="live-loigiai-hdr">Lời giải</div><div>${lgBody}</div></div>`;
          bodyPart = rawInner.slice(0, lgIdx) + rawInner.slice(grp.end);
        }
      }

      // Extract \choice / \choiceTF / \shortans on RAW text before HTML formatting so brace matching stays exact
      let shortAnsHtml = '';
      bodyPart = bodyPart.replace(/\\shortans(?:\[[^\]]*\])?\{([^}]*)\}/g, (_, ans: string) => {
        shortAnsHtml = `<div class="live-shortans"><span>Đáp án ngắn:</span> <b>${escapeHtml(ans.trim())}</b></div>`;
        return '';
      });

      let choicesHtml = '';
      const chMatch = bodyPart.match(/\\choice(TF)?/);
      if (chMatch && chMatch.index !== undefined) {
        const isTF = !!chMatch[1];
        let idx = chMatch.index + chMatch[0].length;
        // Skip optional layout argument like \choice[2]
        while (idx < bodyPart.length && /\s/.test(bodyPart[idx])) idx++;
        if (bodyPart[idx] === '[') {
          const closeBracket = bodyPart.indexOf(']', idx);
          if (closeBracket !== -1) idx = closeBracket + 1;
        }
        const opts: string[] = [];
        for (let k = 0; k < 4; k++) {
          while (idx < bodyPart.length && /\s/.test(bodyPart[idx])) idx++;
          const g = extractBraceGroup(bodyPart, idx);
          if (!g) break;
          opts.push(g.content.trim());
          idx = g.end;
        }
        if (opts.length) {
          const labels = isTF ? ['a)', 'b)', 'c)', 'd)'] : ['A.', 'B.', 'C.', 'D.'];
          const allShort =
            !isTF && opts.every((o) => o.replace(/\\True\b/g, '').replace(/\$/g, '').trim().length <= 18);
          const containerClass = isTF
            ? 'live-choices-tf'
            : allShort
              ? 'live-choices live-choices-4'
              : 'live-choices';
          choicesHtml =
            `<div class="${containerClass}">` +
            opts
              .map((o, i) => {
                const isTrue = /\\True\b/.test(o);
                const cleanO = formatInlineLatex(o.replace(/\\True\b/g, '').trim());
                return `<div class="live-choice-item ${isTrue ? 'live-choice-true' : ''}"><span class="live-choice-label">${labels[i]}</span><span>${cleanO}</span></div>`;
              })
              .join('') +
            '</div>';
          bodyPart = bodyPart.slice(0, chMatch.index) + bodyPart.slice(idx);
        }
      }

      const stemHtml = formatInlineLatex(bodyPart).trim().replace(/\n{2,}/g, '<br/>');
      const label = env === 'vd' ? 'Ví dụ' : env === 'bt' ? 'Bài' : 'Câu';
      const extraTitle = optTitle
        ? ` <span style="font-weight:500;color:#475569">(${escapeHtml(optTitle)})</span>`
        : '';

      outParts.push(
        `<div class="live-ex ${includeHeader ? 'sync-block px-1.5 py-1' : ''}" ${syncClick}><span class="live-ex-title">${label} ${qNum}.${extraTitle}</span> ${stemHtml}${choicesHtml}${shortAnsHtml}${lgHtml}</div>`
      );
    } else if (m[4] !== undefined) {
      outParts.push(
        `<div class="live-section ${includeHeader ? 'sync-block px-1' : ''}" ${syncClick}>${formatInlineLatex(m[4])}</div>`
      );
    } else if (m[5] !== undefined) {
      outParts.push(
        `<div class="live-subsection ${includeHeader ? 'sync-block px-1' : ''}" ${syncClick}>${formatInlineLatex(m[5])}</div>`
      );
    } else if (m[6] !== undefined) {
      outParts.push(
        `<div class="text-center font-bold text-base my-2.5 ${includeHeader ? 'sync-block px-1' : ''}" ${syncClick}>${formatInlineLatex(m[6]).replace(/\n{2,}/g, '<br/>')}</div>`
      );
    } else {
      outParts.push(
        buildTikzPlaceholderHtml(m[0], includeHeader ? 'sync-block' : '', syncClick)
      );
    }

    lastIdx = m.index + m[0].length;
  }

  if (lastIdx < workStr.length) {
    emitLooseText(workStr.slice(lastIdx), lastIdx);
  }

  const headerHtml = includeHeader
    ? `<div class="live-paper-header"><span>DangMath • Xem trước trực tiếp (Bấm vào câu để nhảy dòng)</span><span>${qNum > 0 ? qNum + ' câu hỏi' : 'Tài liệu LaTeX'}</span></div>`
    : '';

  return headerHtml + outParts.join('');
}

export function adjustLiveZoom(delta: number): void {
  liveFontSize = Math.max(12, Math.min(20, liveFontSize + delta));
  const paper = document.getElementById('editor-live-paper');
  if (paper) paper.style.fontSize = liveFontSize + 'px';
}

export function toggleLiveSolutions(): void {
  const chk = document.getElementById('chk-live-sol') as HTMLInputElement | null;
  const paper = document.getElementById('editor-live-paper');
  if (paper && chk) paper.classList.toggle('live-hide-sol', !chk.checked);
}

export function syncPreviewToLine(line: number, shouldScroll = true): void {
  const paper = document.getElementById('editor-live-paper');
  if (!paper) return;
  const nodes = paper.querySelectorAll<HTMLElement>('[data-line-start]');
  if (!nodes.length) return;

  nodes.forEach((n) => n.classList.remove('sync-active'));

  let best: HTMLElement | null = null;
  let bestSpan = Infinity;
  let nearestAbove: HTMLElement | null = null;
  let nearestDist = Infinity;

  nodes.forEach((n) => {
    const s = parseInt(n.getAttribute('data-line-start') || '0', 10);
    const e = parseInt(n.getAttribute('data-line-end') || '0', 10);
    if (line >= s && line <= e) {
      const span = e - s;
      if (span <= bestSpan) {
        bestSpan = span;
        best = n;
      }
    } else if (s <= line && line - s < nearestDist) {
      nearestDist = line - s;
      nearestAbove = n;
    }
  });

  const target = (best ?? nearestAbove) as HTMLElement | null;
  if (target) {
    target.classList.add('sync-active');
    if (shouldScroll) {
      target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }
}

let editorReader: (() => { text: string; line: number }) | null = null;
export function setEditorReader(fn: () => { text: string; line: number }): void {
  editorReader = fn;
}

export function renderLivePreviewNow(): void {
  const paper = document.getElementById('editor-live-paper');
  if (!paper) return;
  const snapshot = editorReader
    ? editorReader()
    : {
        text: (document.getElementById('latex-editor') as HTMLTextAreaElement | null)?.value || '',
        line: 1,
      };
  paper.style.fontSize = liveFontSize + 'px';
  paper.innerHTML = latexToLiveHtml(snapshot.text, true);
  const chkSol = document.getElementById('chk-live-sol') as HTMLInputElement | null;
  if (chkSol) paper.classList.toggle('live-hide-sol', !chkSol.checked);
  renderMath(paper);

  syncPreviewToLine(snapshot.line, false);
}
