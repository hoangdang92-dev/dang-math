import renderMathInElement from 'katex/dist/contrib/auto-render.mjs';
import { escapeHtml } from '../utils';

export let liveFontSize = 15;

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
 * Note: KaTeX auto-render decodes HTML entities (`&lt;`, `&gt;`, `&amp;`) inside text nodes automatically.
 */
export function formatInlineLatex(raw: string): string {
  // Strip unescaped % comments first before escaping
  let s = raw.replace(/(^|[^\\])%[^\n]*/g, '$1');
  // Convert custom LaTeX macros before HTML escaping
  s = s.replace(/\\heva\s*\{([\s\S]*?)\}/g, '\\left\\{\\begin{aligned}$1\\end{aligned}\\right.');
  s = s.replace(/\\hoac\s*\{([\s\S]*?)\}/g, '\\left[\\begin{aligned}$1\\end{aligned}\\right.');

  // Escape HTML entities so raw user LaTeX cannot inject tags or break `<` / `>` math inequalities
  s = escapeHtml(s);

  // Use placeholders for HTML tags emitted by trusted LaTeX transformations
  const htmlTags: string[] = [];
  const stash = (html: string): string => {
    const key = `\x00H${htmlTags.length}\x00`;
    htmlTags.push(html);
    return key;
  };

  s = s.replace(/\\begin\{tikzpicture\}[\s\S]*?\\end\{tikzpicture\}/g, () =>
    stash('<div class="live-tikz-box">📐 <b>Hình vẽ TikZ / Bảng biến thiên</b> — Bấm <b>F5</b> để xem chuẩn PDF</div>')
  );
  s = s.replace(
    /\\begin\{immini\}(?:\[[^\]]*\])?\{([\s\S]*?)\}\{([\s\S]*?)\}/g,
    (_, left: string, right: string) =>
      stash(
        `<div class="grid grid-cols-1 md:grid-cols-3 gap-3 items-start my-1"><div class="md:col-span-2">${left}</div><div>${right}</div></div>`
      )
  );
  s = s.replace(/\\textbf\{([^}]*)\}/g, (_, t: string) => stash(`<b>${t}</b>`));
  s = s.replace(/\\textit\{([^}]*)\}/g, (_, t: string) => stash(`<i>${t}</i>`));
  s = s.replace(/\\emph\{([^}]*)\}/g, (_, t: string) => stash(`<i>${t}</i>`));
  s = s.replace(/\\underline\{([^}]*)\}/g, (_, t: string) => stash(`<u>${t}</u>`));
  s = s.replace(/\\begin\{itemize\}([\s\S]*?)\\end\{itemize\}/g, (_, inner: string) => {
    const items = inner.split(/\\item\b/).map((x) => x.trim()).filter(Boolean);
    return stash('<ul class="list-disc pl-6 my-1.5 space-y-1">' + items.map((x) => `<li>${x}</li>`).join('') + '</ul>');
  });
  s = s.replace(/\\begin\{enumerate\}([\s\S]*?)\\end\{enumerate\}/g, (_, inner: string) => {
    const items = inner.split(/\\item\b/).map((x) => x.trim()).filter(Boolean);
    return stash('<ol class="list-decimal pl-6 my-1.5 space-y-1">' + items.map((x) => `<li>${x}</li>`).join('') + '</ol>');
  });

  // Strip common layout/font commands & stray wrapping braces like `{\Large\bfseries TITLE}`
  s = s.replace(
    /\\(?:Large|large|LARGE|huge|Huge|bfseries|itshape|mdseries|normalfont|centering|newpage|clearpage|noindent|medskip|smallskip|bigskip|hfill)\b/g,
    ''
  );
  s = s.replace(/\\Opensolutionfile[^\n]*|\\Closesolutionfile[^\n]*|\\input\{[^}]*\}|\\include\{[^}]*\}/g, '');
  // Clean simple grouping braces outside math mode (e.g. `{ ĐỀ KIỂM TRA MẪU}`)
  s = s.replace(/^\s*\{([^{}$\\]+)\}\s*$/gm, '$1');
  s = s.replace(/\{\s*([^${}\\]+?)\s*\}/g, (full, inner: string, offset: number, whole: string) => {
    // Only unwrap when preceded by whitespace/start/tag placeholder, not a LaTeX command like `\frac{1}{2}`
    const prev = offset > 0 ? whole[offset - 1] : '';
    if (prev && /[a-zA-Z\\}]/.test(prev)) return full;
    return inner;
  });

  // Clean LaTeX linebreaks outside math (`\\` -> space/br when standalone)
  s = s.replace(/\\\\\s*(?=\n|$)/g, () => stash('<br/>'));

  // Restore stashed safe HTML tags
  s = s.replace(/\x00H(\d+)\x00/g, (_, idx: string) => htmlTags[Number(idx)] ?? '');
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
    /\\begin\{(ex|bt|vd|cau)\}(?:\[([^\]]*)\])?([\s\S]*?)\\end\{\1\}|\\section\*?\{([^}]*)\}|\\subsection\*?\{([^}]*)\}|\\begin\{center\}([\s\S]*?)\\end\{center\}|\\begin\{tikzpicture\}[\s\S]*?\\end\{tikzpicture\}/g;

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
        `<div class="live-tikz-box ${includeHeader ? 'sync-block' : ''}" ${syncClick}>📐 <b>Hình vẽ TikZ / Bảng biến thiên</b> — Bấm <b>F5</b> để xem chuẩn PDF</div>`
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
