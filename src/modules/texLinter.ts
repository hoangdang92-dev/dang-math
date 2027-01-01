import { extractBraceGroup } from './latexPreview';

export type LintSeverity = 'error' | 'warning' | 'info';

export interface LintIssue {
  severity: LintSeverity;
  line: number;
  message: string;
  rule: string;
}

function lineOfOffset(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

function stripCommentsKeepNewlines(src: string): string {
  return src
    .split('\n')
    .map((line) => {
      for (let i = 0; i < line.length; i++) {
        if (line[i] === '%' && (i === 0 || line[i - 1] !== '\\')) {
          return line.slice(0, i);
        }
      }
      return line;
    })
    .join('\n');
}

function countChoiceArgs(block: string, startAfterCmd: number): number {
  let idx = startAfterCmd;
  while (idx < block.length && /\s/.test(block[idx])) idx++;
  if (block[idx] === '[') {
    const close = block.indexOf(']', idx);
    if (close !== -1) idx = close + 1;
  }
  let count = 0;
  for (let k = 0; k < 4; k++) {
    while (idx < block.length && /\s/.test(block[idx])) idx++;
    if (block[idx] !== '{') break;
    const grp = extractBraceGroup(block, idx);
    if (!grp) break;
    count++;
    idx = grp.end;
  }
  return count;
}

/**
 * Static linter for Vietnamese `ex_test` LaTeX documents.
 * Fast enough to run on click (or debounce) directly in the browser.
 */
export function lintLatexDocument(raw: string): LintIssue[] {
  const issues: LintIssue[] = [];
  const src = String(raw || '').replace(/\r\n/g, '\n');
  const clean = stripCommentsKeepNewlines(src);

  // 1. Balanced \begin{env} ... \end{env}
  const envStack: Array<{ name: string; line: number }> = [];
  const envRe = /\\(begin|end)\{([^}]+)\}/g;
  let m: RegExpExecArray | null;
  while ((m = envRe.exec(clean)) !== null) {
    const kind = m[1];
    const name = m[2].trim();
    const line = lineOfOffset(clean, m.index);
    if (kind === 'begin') {
      envStack.push({ name, line });
    } else {
      const top = envStack[envStack.length - 1];
      if (!top) {
        issues.push({
          severity: 'error',
          line,
          rule: 'env-mismatch',
          message: `Thừa \\end{${name}} không có \\begin{${name}} tương ứng.`,
        });
      } else if (top.name !== name) {
        issues.push({
          severity: 'error',
          line,
          rule: 'env-mismatch',
          message: `Đóng sai môi trường: đang mở \\begin{${top.name}} (dòng ${top.line}) nhưng gặp \\end{${name}}.`,
        });
        const foundIdx = [...envStack].reverse().findIndex((e) => e.name === name);
        if (foundIdx !== -1) {
          envStack.splice(envStack.length - 1 - foundIdx, 1);
        }
      } else {
        envStack.pop();
      }
    }
  }
  for (const unclosed of envStack) {
    issues.push({
      severity: 'error',
      line: unclosed.line,
      rule: 'env-unclosed',
      message: `Môi trường \\begin{${unclosed.name}} chưa được đóng bằng \\end{${unclosed.name}}.`,
    });
  }

  // 2. Balanced curly braces { }
  const braceStack: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const prev = i > 0 ? clean[i - 1] : '';
    if (prev === '\\') continue;
    if (ch === '{') braceStack.push(i);
    else if (ch === '}') {
      if (!braceStack.length) {
        issues.push({
          severity: 'error',
          line: lineOfOffset(clean, i),
          rule: 'brace-extra',
          message: 'Thừa dấu ngoặc nhọn đóng `}`.',
        });
      } else {
        braceStack.pop();
      }
    }
  }
  for (const unclosedPos of braceStack.slice(0, 5)) {
    issues.push({
      severity: 'error',
      line: lineOfOffset(clean, unclosedPos),
      rule: 'brace-unclosed',
      message: 'Thiếu dấu ngoặc nhọn đóng `}` tương ứng.',
    });
  }
  if (braceStack.length > 5) {
    issues.push({
      severity: 'warning',
      line: lineOfOffset(clean, braceStack[5]),
      rule: 'brace-unclosed',
      message: `Còn thêm ${braceStack.length - 5} dấu \`{\` chưa đóng.`,
    });
  }

  // 3. Odd inline $ signs per blank-line paragraph (skip $$ and \$ and verbatim/tikz)
  const bodyNoTikz = clean.replace(/\\begin\{tikzpicture\}[\s\S]*?\\end\{tikzpicture\}/g, (blk) =>
    blk.replace(/[^\n]/g, ' ')
  );
  let pOffset = 0;
  for (const para of bodyNoTikz.split(/(\n\s*\n)/)) {
    if (para.trim()) {
      const strippedDD = para.replace(/\$\$/g, '  ');
      let dollarCount = 0;
      let firstDollar = -1;
      for (let i = 0; i < strippedDD.length; i++) {
        if (strippedDD[i] === '$' && (i === 0 || strippedDD[i - 1] !== '\\')) {
          if (firstDollar === -1) firstDollar = i;
          dollarCount++;
        }
      }
      if (dollarCount % 2 === 1) {
        issues.push({
          severity: 'error',
          line: lineOfOffset(bodyNoTikz, pOffset + firstDollar),
          rule: 'math-unclosed',
          message: 'Số lượng dấu `$` bị lẻ trong đoạn này (thiếu đóng công thức toán).',
        });
      }
    }
    pOffset += para.length;
  }

  // 4. Inspect each question block (ex / bt / vd / cau)
  const qRe = /\\begin\{(ex|bt|vd|cau)\}([\s\S]*?)\\end\{\1\}/g;
  let qNum = 0;
  while ((m = qRe.exec(clean)) !== null) {
    qNum++;
    const env = m[1];
    const body = m[2];
    const qStartOffset = m.index;
    const qLine = lineOfOffset(clean, qStartOffset);

    // Check preceding %[ID6] comment within 3 lines above in RAW source
    if (env === 'ex') {
      const beforeLines = src.slice(0, qStartOffset).split('\n').slice(-4).join('\n');
      const hasId = /\[[0126789][CDHKVTL][0-9A-Z][NHVC][0-9A-Z]\s*-\s*\d{1,2}\]/i.test(beforeLines) ||
        /\[[0126789][CDHKVTL][0-9A-Z][NHVC][0-9A-Z]\s*-\s*\d{1,2}\]/i.test(body.slice(0, 120));
      if (!hasId) {
        issues.push({
          severity: 'info',
          line: qLine,
          rule: 'missing-id6',
          message: `Câu ${qNum}: chưa gắn mã %[ID6] phía trên câu hỏi.`,
        });
      }
    }

    // Check \choice
    const chMatch = body.match(/\\choice(TF)?\b/);
    if (chMatch && chMatch.index !== undefined) {
      const isTF = !!chMatch[1];
      const chLine = lineOfOffset(clean, qStartOffset + m[0].indexOf(body) + chMatch.index);
      const numArgs = countChoiceArgs(body, chMatch.index + chMatch[0].length);
      if (numArgs < 4) {
        issues.push({
          severity: 'error',
          line: chLine,
          rule: 'choice-args',
          message: `Câu ${qNum}: \\${isTF ? 'choiceTF' : 'choice'} chỉ có ${numArgs}/4 phương án {…}.`,
        });
      }
      const trueCount = (body.slice(chMatch.index).match(/\\True\b/g) || []).length;
      if (!isTF) {
        if (trueCount === 0) {
          issues.push({
            severity: 'error',
            line: chLine,
            rule: 'missing-true',
            message: `Câu ${qNum}: thiếu \\True đánh dấu đáp án đúng trong \\choice.`,
          });
        } else if (trueCount > 1) {
          issues.push({
            severity: 'warning',
            line: chLine,
            rule: 'multi-true',
            message: `Câu ${qNum}: có ${trueCount} dấu \\True trong \\choice (câu 4 lựa chọn chỉ nên có 1).`,
          });
        }
      } else if (trueCount === 0) {
        issues.push({
          severity: 'info',
          line: chLine,
          rule: 'tf-all-false',
          message: `Câu ${qNum}: cả 4 mệnh đề \\choiceTF đều không có \\True (kiểm tra nếu không cố ý cả 4 Sai).`,
        });
      }
    }

    // Check \shortans{}
    const saMatch = body.match(/\\shortans(?:\[[^\]]*\])?\{([^}]*)\}/);
    if (saMatch && saMatch.index !== undefined && !saMatch[1].trim()) {
      issues.push({
        severity: 'warning',
        line: lineOfOffset(clean, qStartOffset + m[0].indexOf(body) + saMatch.index),
        rule: 'empty-shortans',
        message: `Câu ${qNum}: \\shortans{} đang để trống đáp án.`,
      });
    }

    // Check \loigiai brace
    const lgIdx = body.indexOf('\\loigiai');
    if (lgIdx !== -1) {
      const bStart = body.indexOf('{', lgIdx);
      if (bStart === -1 || !extractBraceGroup(body, bStart)) {
        issues.push({
          severity: 'error',
          line: lineOfOffset(clean, qStartOffset + m[0].indexOf(body) + lgIdx),
          rule: 'loigiai-brace',
          message: `Câu ${qNum}: \\loigiai thiếu hoặc chưa đóng ngoặc nhọn \`{ ... }\`.`,
        });
      }
    }
  }

  // 5. Check tabular rows missing `\\` before `\hline`
  const tabRe = /\\begin\{tabular\}(?:\[[^\]]*\])?\{[^}]*\}([\s\S]*?)\\end\{tabular\}/g;
  while ((m = tabRe.exec(clean)) !== null) {
    const bodyStart = m.index + m[0].indexOf(m[1]);
    const tabLines = m[1].split('\n');
    let offset = bodyStart;
    for (let i = 0; i < tabLines.length; i++) {
      const cur = tabLines[i];
      if (/\\hline\b/.test(cur)) {
        const beforeHline = cur.slice(0, cur.indexOf('\\hline')).trim();
        if (beforeHline && !beforeHline.endsWith('\\\\') && !/\]$/.test(beforeHline)) {
          issues.push({
            severity: 'warning',
            line: lineOfOffset(clean, offset),
            rule: 'tabular-linebreak',
            message: 'Có nội dung trước \\hline nhưng thiếu `\\\\` kết thúc dòng bảng.',
          });
        }
      }
      offset += cur.length + 1;
    }
  }

  // 6. Check TikZ lines missing trailing semicolon
  const tikzRe = /\\begin\{tikzpicture\}(?:\[[^\]]*\])?([\s\S]*?)\\end\{tikzpicture\}/g;
  while ((m = tikzRe.exec(clean)) !== null) {
    const bodyStart = m.index + m[0].indexOf(m[1]);
    const tBody = m[1];
    const cmdStartRe = /^[ \t]*(\\(?:draw|fill|filldraw|path|shade|clip|node|coordinate)\b)/gm;
    let cm: RegExpExecArray | null;
    while ((cm = cmdStartRe.exec(tBody)) !== null) {
      const cmdOffset = cm.index + cm[0].indexOf(cm[1]);
      const searchFrom = cm.index + cm[0].length;
      const rest = tBody.slice(searchFrom);
      const nextCmdRel = rest.search(/\n[ \t]*\\(?:draw|fill|filldraw|path|shade|clip|node|coordinate|foreach|begin|end)\b/);
      const stmt = nextCmdRel === -1 ? rest : rest.slice(0, nextCmdRel);
      if (!stmt.includes(';')) {
        issues.push({
          severity: 'warning',
          line: lineOfOffset(clean, bodyStart + cmdOffset),
          rule: 'tikz-semicolon',
          message: `Lệnh TikZ \`${cm[1]}\` có vẻ thiếu dấu chấm phẩy \`;\` ở cuối câu lệnh.`,
        });
      }
    }
  }

  // Sort by severity then line number
  const rank: Record<LintSeverity, number> = { error: 0, warning: 1, info: 2 };
  issues.sort((a, b) => rank[a.severity] - rank[b.severity] || a.line - b.line);
  return issues;
}
