import JSZip from 'jszip';
import type { GeneratedExam, GeneratedExamItem, MatrixRow, QuestionItem, QuestionLevel } from '../types';
import { saveState, state } from '../state';
import { downloadTex, escapeAttr, escapeHtml, fileToBase64, getExTestSty, matchesIdPattern } from '../utils';
import {
  LatexCompileError,
  buildFullMathPreamble,
  getSavedCompileBackend,
  getSavedTexCompiler,
  runLatexCompile,
} from './latexCompiler';
import { callGeminiWithFallback, getPreferredModel, getSavedApiKey } from './aiAudit';
import { extractBraceGroup, latexToLiveHtml, renderMath } from './latexPreview';
import { showBanner, showCompactStatus } from './ui';
import { buildXlsxBlob, triggerBlobDownload } from './xlsxExport';

let lastMatrixPdfUrl: string | null = null;

/**
 * Unbiased Fisher-Yates shuffle.
 */
function shuffleArray<T>(input: T[]): T[] {
  const arr = [...input];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Detect choices that reference option positions (e.g. "Cả A và B", "Tất cả đều đúng").
 */
const LOCK_CHOICE_RE =
  /\b(cả\s+(a|b|c|d|hai|ba)|tất\s+cả|đều\s+đúng|đều\s+sai|không\s+có\s+(phương\s+án|đáp\s+án)|phương\s+án\s+(a|b|c|d)\s+và)\b/i;

const CHOICE_LETTERS = ['A', 'B', 'C', 'D'] as const;

interface ParsedChoiceBlock {
  start: number;
  end: number;
  prefix: string;
  options: string[];
  isTF: boolean;
}

function findChoiceBlock(tex: string): ParsedChoiceBlock | null {
  const re = /\\choice(TF)?\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tex)) !== null) {
    const isTF = !!m[1];
    let idx = m.index + m[0].length;
    // Skip optional layout argument like [2] or [t]
    while (idx < tex.length && /\s/.test(tex[idx])) idx++;
    if (tex[idx] === '[') {
      const closeBracket = tex.indexOf(']', idx);
      if (closeBracket !== -1) idx = closeBracket + 1;
    }
    const prefixEnd = idx;
    const options: string[] = [];
    let ok = true;
    for (let k = 0; k < 4; k++) {
      while (idx < tex.length && /\s/.test(tex[idx])) idx++;
      const grp = extractBraceGroup(tex, idx);
      if (!grp) {
        ok = false;
        break;
      }
      options.push(grp.content);
      idx = grp.end;
    }
    if (ok && options.length === 4) {
      return {
        start: m.index,
        end: idx,
        prefix: tex.slice(m.index, prefixEnd),
        options,
        isTF,
      };
    }
  }
  return null;
}

function extractShortAnswer(tex: string): string {
  const m = tex.match(/\\shortans(?:\[[^\]]*\])?\{([^}]*)\}/);
  return m ? m[1].trim() : '';
}

function processQuestionForExam(
  q: QuestionItem,
  opts: {
    shuffleChoices: boolean;
    shuffleTF: boolean;
    smartLockChoices: boolean;
  }
): GeneratedExamItem {
  let outTex = q.tex;
  let answer = 'TL';

  if (q.type === 'TLN') {
    answer = extractShortAnswer(outTex) || '?';
    return { uid: q.uid, id: q.id, type: q.type, tex: outTex, answer };
  }

  const block = findChoiceBlock(outTex);
  if (!block) {
    return { uid: q.uid, id: q.id, type: q.type, tex: outTex, answer };
  }

  let workingOptions = block.options;
  const shouldShuffle = block.isTF ? opts.shuffleTF : opts.shuffleChoices;
  const hasLockedPhrase =
    opts.smartLockChoices && workingOptions.some((o) => LOCK_CHOICE_RE.test(o));

  if (shouldShuffle && !hasLockedPhrase) {
    workingOptions = shuffleArray(workingOptions);
    const rebuilt =
      block.prefix + '\n' + workingOptions.map((o) => `{${o}}`).join('\n');
    outTex = outTex.slice(0, block.start) + rebuilt + outTex.slice(block.end);
  }

  if (block.isTF) {
    answer = workingOptions.map((o) => (/\\True\b/.test(o) ? 'Đ' : 'S')).join('');
  } else {
    const trueIndices: number[] = [];
    workingOptions.forEach((o, i) => {
      if (/\\True\b/.test(o)) trueIndices.push(i);
    });
    answer = trueIndices.length
      ? trueIndices.map((i) => CHOICE_LETTERS[i] ?? String(i + 1)).join('/')
      : '?';
  }

  return { uid: q.uid, id: q.id, type: q.type, tex: outTex, answer };
}

export async function extractMatrixFromFile(file: File | null): Promise<void> {
  if (!file) return;
  const apiKey = getSavedApiKey();
  const fileInput = document.getElementById('matrix-pdf-input') as HTMLInputElement | null;
  if (!apiKey) {
    alert('Vui lòng mở mục "⚙ Cài đặt" ở góc trên bên phải để nhập Gemini API Key trước!');
    if (fileInput) fileInput.value = '';
    return;
  }

  const btn = document.getElementById('btn-extract-matrix') as HTMLButtonElement | null;
  const statusEl = document.getElementById('matrix-ai-status');
  const preferredModel = getPreferredModel();
  const replaceOld = !!(document.getElementById('chk-replace-matrix') as HTMLInputElement | null)?.checked;

  if (btn) btn.disabled = true;
  if (statusEl) {
    statusEl.textContent = `Đang đọc & bóc tách chi tiết từng Bài từ "${file.name}"...`;
    statusEl.className = 'text-xs text-indigo-700 font-medium';
  }

  try {
    const base64Data = await fileToBase64(file);
    const prompt = `Bạn là giáo viên Toán/Vật lí THPT Việt Nam am hiểu chuẩn mã hóa ID6 của nhóm Toán và LaTeX (dạng [Lớp][Môn][Chương][Mức độ N/H/V/C][Bài]-[Dạng], ví dụ: 2D1H1-2 là Toán 12 Chương 1 Bài 1 Dạng 2 mức Thông hiểu; 2D1?1 là mẫu đại diện cho mọi mức độ của Bài 1 Chương 1 Toán 12).
Hãy phân tích file PDF/Ảnh đính kèm (có thể là bảng ma trận đề thi hoặc một đề thi cụ thể) và BÓC TÁCH CHI TIẾT ĐẾN TỪNG BÀI (và từng Dạng nếu xác định rõ).
Trả về DUY NHẤT một JSON hợp lệ theo cấu trúc:
{
  "rows": [
    { "label": "Bài 1: Tính đơn điệu của hàm số", "prefix": "2D1?1", "type": "ABCD", "level": "N", "count": 2 }
  ],
  "note": "Tóm tắt ngắn gọn tiếng Việt (VD: Đã bóc tách 8 dòng chi tiết theo từng bài - tổng 22 câu)"
}
Quy tắc bắt buộc cho từng dòng:
- label: Tên ngắn gọn của Bài học / Dạng bài bằng tiếng Việt (ví dụ: "Bài 1: Tính đơn điệu", "Bài 2: GTLN - GTNN").
- prefix: Bắt buộc chi tiết đến TỪNG BÀI theo mẫu ID6 dùng dấu ? ở vị trí mức độ (ví dụ "2D1?1" cho Bài 1, "2D1?1-2" cho Bài 1 Dạng 2, "0P2?3" cho Vật lí 10 Chương 2 Bài 3). Nếu không chắc chương/bài thì để trống "".
- type: Chỉ dùng "ABCD" (trắc nghiệm 4 lựa chọn), "TF" (đúng/sai), "TLN" (trả lời ngắn), hoặc "" (tất cả/tự luận).
- level: Chỉ dùng "N" (nhận biết), "H" (thông hiểu), "V" (vận dụng), "C" (vận dụng cao), hoặc "" (nếu không rõ).
- count: Số nguyên dương >= 1. Gom nhóm các câu trùng (prefix, type, level) lại với nhau.`;

    const { parsed, usedModel } = await callGeminiWithFallback(apiKey, preferredModel, [
      { text: prompt },
      { inlineData: { mimeType: file.type || 'application/pdf', data: base64Data } },
    ]);

    const rawRows = parsed.rows;
    if (!Array.isArray(rawRows) || rawRows.length === 0) {
      throw new Error('AI không tìm thấy cấu trúc ma trận/câu hỏi hợp lệ trong file.');
    }

    const cleanRows: MatrixRow[] = rawRows.map((r: Record<string, unknown>) => ({
      label: String(r.label || '').trim(),
      prefix: String(r.prefix || '').trim().toUpperCase(),
      type: ['ABCD', 'TF', 'TLN', ''].includes(String(r.type))
        ? (String(r.type) as MatrixRow['type'])
        : '',
      level: ['N', 'H', 'V', 'C', ''].includes(String(r.level))
        ? (String(r.level) as QuestionLevel)
        : '',
      count: Math.max(1, parseInt(String(r.count), 10) || 1),
    }));

    if (replaceOld) state.matrixRows = cleanRows;
    else state.matrixRows.push(...cleanRows);

    saveState();
    renderMatrix();

    if (statusEl) {
      statusEl.textContent = `✓ Đã bóc tách ${cleanRows.length} dòng chi tiết từng bài (${usedModel})`;
      statusEl.className = 'text-xs text-emerald-700 font-medium';
    }
    showBanner(
      'success',
      `<b>Nhận diện ma trận chi tiết thành công từ "${escapeHtml(file.name)}":</b> ${escapeHtml(String(parsed.note || ''))} (Model: <span class="mono">${escapeHtml(usedModel)}</span>). Đã tự động lưu vào bảng ma trận.`
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (statusEl) {
      statusEl.textContent = `Lỗi: ${msg}`;
      statusEl.className = 'text-xs text-rose-600 font-medium';
    }
    showBanner('error', `Không thể nhận diện ma trận từ file: ${escapeHtml(msg)}`);
  } finally {
    if (btn) btn.disabled = false;
    if (fileInput) fileInput.value = '';
  }
}

export function countAvailable(row: MatrixRow): number {
  return state.bank.filter((q) => {
    if (row.prefix && !matchesIdPattern(q.id, row.prefix)) return false;
    if (row.type && q.type !== row.type) return false;
    if (row.level && q.level !== row.level) return false;
    return true;
  }).length;
}

export function updateMatrixCell(idx: number, field: keyof MatrixRow, value: string): void {
  const row = state.matrixRows[idx];
  if (!row) return;
  if (field === 'label') {
    row.label = value;
    saveState();
    return;
  }
  if (field === 'prefix') row.prefix = value.toUpperCase();
  else if (field === 'type') row.type = value as MatrixRow['type'];
  else if (field === 'level') row.level = value as QuestionLevel;
  else if (field === 'count') row.count = Math.max(1, Number(value) || 1);
  saveState();
  renderMatrix();
}

export function removeMatrixRow(idx: number): void {
  state.matrixRows.splice(idx, 1);
  saveState();
  renderMatrix();
}

export function renderMatrix(): void {
  const tbody = document.getElementById('matrix-tbody');
  if (!tbody) return;
  tbody.innerHTML = state.matrixRows
    .map((row, idx) => {
      const avail = countAvailable(row);
      return `
        <tr>
          <td class="border p-1.5"><input type="text" value="${escapeAttr(row.label || '')}" onchange="updateMatrixCell(${idx}, 'label', this.value)" class="w-full border rounded px-2 py-1" placeholder="VD: Bài 1: Tính đơn điệu" /></td>
          <td class="border p-1.5"><input type="text" value="${escapeAttr(row.prefix)}" onchange="updateMatrixCell(${idx}, 'prefix', this.value)" class="w-full border rounded px-2 py-1 mono" placeholder="VD: 2D1?1" /></td>
          <td class="border p-1.5">
            <select onchange="updateMatrixCell(${idx}, 'type', this.value)" class="w-full border rounded px-2 py-1">
              <option value="" ${row.type === '' ? 'selected' : ''}>Tất cả</option>
              <option value="ABCD" ${row.type === 'ABCD' ? 'selected' : ''}>ABCD</option>
              <option value="TF" ${row.type === 'TF' ? 'selected' : ''}>Đúng/Sai</option>
              <option value="TLN" ${row.type === 'TLN' ? 'selected' : ''}>TLN</option>
            </select>
          </td>
          <td class="border p-1.5">
            <select onchange="updateMatrixCell(${idx}, 'level', this.value)" class="w-full border rounded px-2 py-1">
              <option value="" ${row.level === '' ? 'selected' : ''}>Tất cả</option>
              <option value="N" ${row.level === 'N' ? 'selected' : ''}>N</option>
              <option value="H" ${row.level === 'H' ? 'selected' : ''}>H</option>
              <option value="V" ${row.level === 'V' ? 'selected' : ''}>V</option>
              <option value="C" ${row.level === 'C' ? 'selected' : ''}>C</option>
            </select>
          </td>
          <td class="border p-1.5"><input type="number" min="1" value="${row.count}" onchange="updateMatrixCell(${idx}, 'count', this.value)" class="w-full border rounded px-2 py-1 text-center" /></td>
          <td class="border p-1.5 text-center font-semibold ${avail < row.count ? 'text-rose-600' : 'text-emerald-700'}">${avail}</td>
          <td class="border p-1.5 text-center"><button onclick="removeMatrixRow(${idx})" class="text-rose-600 hover:underline">Xóa</button></td>
        </tr>`;
    })
    .join('');
}

export function addMatrixRow(): void {
  state.matrixRows.push({ label: '', prefix: '', type: 'ABCD', level: '', count: 1 });
  saveState();
  renderMatrix();
}

export function saveMatrixJson(): void {
  downloadTex('ma_tran_de_chi_tiet.json', JSON.stringify(state.matrixRows, null, 2));
}

export async function loadMatrixJson(file: File | null): Promise<void> {
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (!Array.isArray(parsed)) throw new Error('Invalid');
    state.matrixRows = parsed as MatrixRow[];
    saveState();
    renderMatrix();
  } catch {
    alert('File JSON không hợp lệ.');
  }
}

export function generateExams(): void {
  if (!state.bank.length) {
    alert('Ngân hàng đang trống!');
    return;
  }
  const num = Math.max(
    1,
    Math.min(24, Number((document.getElementById('num-exams') as HTMLInputElement | null)?.value) || 1)
  );
  const shuffleQuestions =
    (document.getElementById('chk-shuffle-questions') as HTMLInputElement | null)?.checked ?? true;
  const shuffleChoices =
    (document.getElementById('chk-shuffle-choices') as HTMLInputElement | null)?.checked ?? true;
  const shuffleTF =
    (document.getElementById('chk-shuffle-tf') as HTMLInputElement | null)?.checked ?? false;
  const smartLockChoices =
    (document.getElementById('chk-smart-lock-choices') as HTMLInputElement | null)?.checked ?? true;
  const groupByType =
    (document.getElementById('chk-group-by-type') as HTMLInputElement | null)?.checked ?? true;

  // Pick a base exam set from matrix (for fair multi-code shuffling) or sample fresh per code
  const typeOrder: Record<string, number> = { ABCD: 0, TF: 1, TLN: 2, OTHER: 3 };
  state.generatedExams = [];

  for (let e = 0; e < num; e++) {
    const used = new Set<string>();
    const rawItems: QuestionItem[] = [];

    for (const row of state.matrixRows) {
      const pool = shuffleArray(
        state.bank.filter((q) => {
          if (used.has(q.uid)) return false;
          if (row.prefix && !matchesIdPattern(q.id, row.prefix)) return false;
          if (row.type && q.type !== row.type) return false;
          if (row.level && q.level !== row.level) return false;
          return true;
        })
      );

      for (const q of pool.slice(0, row.count)) {
        used.add(q.uid);
        rawItems.push(q);
      }
    }

    let ordered: QuestionItem[] = rawItems;
    if (shuffleQuestions) {
      if (groupByType) {
        const buckets: Record<string, QuestionItem[]> = { ABCD: [], TF: [], TLN: [], OTHER: [] };
        for (const q of rawItems) (buckets[q.type] || buckets.OTHER).push(q);
        ordered = [
          ...shuffleArray(buckets.ABCD),
          ...shuffleArray(buckets.TF),
          ...shuffleArray(buckets.TLN),
          ...shuffleArray(buckets.OTHER),
        ];
      } else {
        ordered = shuffleArray(rawItems);
      }
    } else if (groupByType) {
      ordered = [...rawItems].sort((a, b) => (typeOrder[a.type] ?? 3) - (typeOrder[b.type] ?? 3));
    }

    const items = ordered.map((q) =>
      processQuestionForExam(q, { shuffleChoices, shuffleTF, smartLockChoices })
    );
    const code = String(101 + e).padStart(3, '0');
    state.generatedExams.push({ code, items });
  }

  renderAnswerKeyBox();
  renderGeneratedExams();
  showCompactStatus(`✓ Đã tạo & trộn ${state.generatedExams.length} mã đề!`);
}

function renderAnswerKeyBox(): void {
  const box = document.getElementById('answer-key-box');
  if (!box) return;
  if (!state.generatedExams.length) {
    box.classList.add('hidden');
    return;
  }

  const maxLen = Math.max(...state.generatedExams.map((ex) => ex.items.length), 0);
  if (!maxLen) {
    box.classList.add('hidden');
    return;
  }

  const headerCols = state.generatedExams
    .map((ex) => `<th class="border p-1.5 text-center bg-emerald-50 text-emerald-900">Mã ${escapeHtml(ex.code)}</th>`)
    .join('');

  const bodyRows: string[] = [];
  for (let i = 0; i < maxLen; i++) {
    const sampleType = state.generatedExams[0].items[i]?.type || '';
    const cells = state.generatedExams
      .map((ex) => {
        const it = ex.items[i];
        if (!it) return '<td class="border p-1.5 text-center text-slate-300">-</td>';
        return `<td class="border p-1.5 text-center font-bold mono text-indigo-700">${escapeHtml(it.answer)}</td>`;
      })
      .join('');
    bodyRows.push(
      `<tr><td class="border p-1.5 text-center font-semibold bg-slate-50">${i + 1}</td><td class="border p-1.5 text-center text-slate-500">${escapeHtml(sampleType)}</td>${cells}</tr>`
    );
  }

  box.classList.remove('hidden');
  box.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h3 class="font-bold text-emerald-800 text-sm">🔑 Bảng đáp án tổng hợp (${state.generatedExams.length} mã đề × ${maxLen} câu)</h3>
      <div class="flex gap-2 text-xs">
        <button onclick="exportAnswerKeyCsv()" class="bg-teal-600 hover:bg-teal-700 text-white px-2.5 py-1 rounded-lg font-medium">📊 Xuất CSV (Excel)</button>
        <button onclick="exportAnswerKeyLatex()" class="bg-indigo-600 hover:bg-indigo-700 text-white px-2.5 py-1 rounded-lg font-medium">📋 Xuất LaTeX</button>
      </div>
    </div>
    <div class="overflow-x-auto max-h-64">
      <table class="w-full text-xs border-collapse">
        <thead>
          <tr class="bg-slate-100 text-slate-700">
            <th class="border p-1.5 w-12">Câu</th>
            <th class="border p-1.5 w-16">Dạng</th>
            ${headerCols}
          </tr>
        </thead>
        <tbody>${bodyRows.join('')}</tbody>
      </table>
    </div>`;
}

export function renderGeneratedExams(): void {
  const el = document.getElementById('generated-exams');
  if (!el) return;
  const pretty = !!(document.getElementById('chk-exam-pretty') as HTMLInputElement | null)?.checked;

  el.innerHTML = state.generatedExams
    .map(
      (ex: GeneratedExam, eIdx) => `
      <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 class="font-bold text-indigo-800">Mã đề ${escapeHtml(ex.code)} (${ex.items.length} câu)</h3>
          <button onclick="compilePdfOnline(${eIdx})" class="bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium px-3 py-1 rounded-lg">
            📄 Biên dịch PDF mã đề ${escapeHtml(ex.code)}
          </button>
        </div>
        ${ex.items
          .map(
            (q, i) => `
          <div class="text-xs border rounded-lg p-2 bg-slate-50 space-y-1">
            <div class="flex flex-wrap items-center justify-between gap-1 font-semibold text-slate-600">
              <span>Câu ${i + 1} • <span class="mono text-indigo-700">${escapeHtml(q.id)}</span> • ${escapeHtml(q.type)}</span>
              <span class="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 mono font-bold">Đáp án: ${escapeHtml(q.answer)}</span>
            </div>
            ${
              pretty
                ? `<div class="live-paper !p-3 !min-h-0 !shadow-none !border-slate-200 text-[13.5px]">${latexToLiveHtml(q.tex, false, i)}</div>`
                : `<pre class="mono overflow-x-auto">${escapeHtml(q.tex)}</pre>`
            }
          </div>`
          )
          .join('')}
      </div>`
    )
    .join('');

  if (pretty) renderMath(el);
}

export function exportAnswerKeyCsv(): void {
  if (!state.generatedExams.length) {
    alert('Hãy bấm "🔀 Trộn & Bốc đề ngay" trước.');
    return;
  }
  const csvEscape = (s: string) => `"${String(s).replace(/"/g, '""')}"`;
  const maxLen = Math.max(...state.generatedExams.map((ex) => ex.items.length), 0);

  const header = ['Câu', 'Dạng', ...state.generatedExams.map((ex) => `Mã ${ex.code}`)];
  const lines = [header.map(csvEscape).join(',')];

  for (let i = 0; i < maxLen; i++) {
    const sampleType = state.generatedExams[0].items[i]?.type || '';
    const row = [
      String(i + 1),
      sampleType,
      ...state.generatedExams.map((ex) => ex.items[i]?.answer || ''),
    ];
    lines.push(row.map(csvEscape).join(','));
  }

  // Add ID6 traceability sheet section below
  lines.push('');
  lines.push(['Mã ID6 theo mã đề'].map(csvEscape).join(','));
  for (let i = 0; i < maxLen; i++) {
    const row = [
      String(i + 1),
      'ID6',
      ...state.generatedExams.map((ex) => ex.items[i]?.id || ''),
    ];
    lines.push(row.map(csvEscape).join(','));
  }

  // UTF-8 BOM so Microsoft Excel renders Vietnamese diacritics accurately
  downloadTex('bang_dap_an.csv', '\uFEFF' + lines.join('\r\n'));
  showCompactStatus('✓ Đã xuất bảng đáp án .csv (mở được ngay bằng Excel)');
}

export function exportAnswerKeyLatex(): void {
  if (!state.generatedExams.length) {
    alert('Hãy bấm "🔀 Trộn & Bốc đề ngay" trước.');
    return;
  }
  const maxLen = Math.max(...state.generatedExams.map((ex) => ex.items.length), 0);
  const colSpec = '|c|c|' + state.generatedExams.map(() => 'c|').join('');
  const texEscape = (s: string) => s.replace(/([_%&#$])/g, '\\$1');

  const headerCells = [
    '\\textbf{Câu}',
    '\\textbf{Dạng}',
    ...state.generatedExams.map((ex) => `\\textbf{Mã ${texEscape(ex.code)}}`),
  ].join(' & ');

  const rows: string[] = [];
  for (let i = 0; i < maxLen; i++) {
    const sampleType = state.generatedExams[0].items[i]?.type || '';
    const cells = [
      String(i + 1),
      texEscape(sampleType),
      ...state.generatedExams.map((ex) => `\\textbf{${texEscape(ex.items[i]?.answer || '-')}}`),
    ];
    rows.push(cells.join(' & ') + ' \\\\ \\hline');
  }

  const out = `\\documentclass[12pt,a4paper]{article}
\\usepackage[utf8]{vietnam}
\\usepackage[top=1.5cm,bottom=1.5cm,left=1.5cm,right=1.5cm]{geometry}
\\usepackage{longtable}
\\begin{document}
\\begin{center}
{\\Large\\bfseries BẢNG ĐÁP ÁN TỔNG HỢP}
\\end{center}
\\begin{center}
\\renewcommand{\\arraystretch}{1.35}
\\begin{longtable}{${colSpec}}
\\hline
${headerCells} \\\\ \\hline
\\endfirsthead
\\hline
${headerCells} \\\\ \\hline
\\endhead
${rows.join('\n')}
\\end{longtable}
\\end{center}
\\end{document}
`;
  downloadTex('bang_dap_an.tex', out);
  showCompactStatus('✓ Đã xuất bảng đáp án .tex');
}

export function exportGeneratedExams(): void {
  if (!state.generatedExams.length) {
    alert('Hãy bấm "🔀 Trộn & Bốc đề ngay" trước.');
    return;
  }
  const wrap = !!(document.getElementById('wrap-latex') as HTMLInputElement | null)?.checked;
  let out = '';
  if (wrap) {
    out += String.raw`\documentclass[12pt,a4paper]{article}` + '\n';
    out += String.raw`\usepackage[utf8]{vietnam}` + '\n';
    out += String.raw`\usepackage[top=1.5cm,bottom=1.5cm,left=1.5cm,right=1.5cm]{geometry}` + '\n';
    out += String.raw`\usepackage{amsmath,amssymb,amsfonts}` + '\n';
    out += String.raw`\usepackage[solcolor]{ex_test}` + '\n';
    out += String.raw`\begin{document}` + '\n\n';
  }
  state.generatedExams.forEach((ex) => {
    out += `% ============== MÃ ĐỀ ${ex.code} ==============\n\\Opensolutionfile{ans}[ans/ans_${ex.code}]\n\n`;
    out += ex.items.map((q) => q.tex).join('\n\n');
    out += `\n\n\\Closesolutionfile{ans}\n\\newpage\n\n`;
  });
  if (wrap) out += `\\end{document}\n`;
  downloadTex('de_thi_da_tron.tex', out);
}

function buildAnswerKeyCsvText(): string {
  const maxLen = Math.max(...state.generatedExams.map((ex) => ex.items.length), 0);
  const csvEscape = (val: string) => `"${String(val).replace(/"/g, '""')}"`;
  const lines: string[] = [];
  lines.push(['Câu', 'Dạng', ...state.generatedExams.map((ex) => `Mã ${ex.code}`)].map(csvEscape).join(','));
  for (let i = 0; i < maxLen; i++) {
    const sampleType = state.generatedExams[0].items[i]?.type || '';
    lines.push([String(i + 1), sampleType, ...state.generatedExams.map((ex) => ex.items[i]?.answer || '')].map(csvEscape).join(','));
  }
  lines.push('');
  lines.push(['Mã ID6 theo mã đề'].map(csvEscape).join(','));
  for (let i = 0; i < maxLen; i++) {
    lines.push([String(i + 1), 'ID6', ...state.generatedExams.map((ex) => ex.items[i]?.id || '')].map(csvEscape).join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}

function buildAnswerKeyLatexText(): string {
  const maxLen = Math.max(...state.generatedExams.map((ex) => ex.items.length), 0);
  const colSpec = '|c|c|' + state.generatedExams.map(() => 'c|').join('');
  const texEscape = (s: string) => s.replace(/([_%&#$])/g, '\\$1');
  const headerCells = ['\\textbf{Câu}', '\\textbf{Dạng}', ...state.generatedExams.map((ex) => `\\textbf{Mã ${texEscape(ex.code)}}`)].join(' & ');
  const rows: string[] = [];
  for (let i = 0; i < maxLen; i++) {
    const sampleType = state.generatedExams[0].items[i]?.type || '';
    const cells = [String(i + 1), texEscape(sampleType), ...state.generatedExams.map((ex) => `\\textbf{${texEscape(ex.items[i]?.answer || '-')}}`)];
    rows.push(cells.join(' & ') + ' \\\\ \\hline');
  }
  return `\\documentclass[12pt,a4paper]{article}
\\usepackage[utf8]{vietnam}
\\usepackage[top=1.5cm,bottom=1.5cm,left=1.5cm,right=1.5cm]{geometry}
\\usepackage{longtable}
\\begin{document}
\\begin{center}
{\\Large\\bfseries BẢNG ĐÁP ÁN TỔNG HỢP}
\\end{center}
\\begin{center}
\\renewcommand{\\arraystretch}{1.35}
\\begin{longtable}{${colSpec}}
\\hline
${headerCells} \\\\ \\hline
\\endfirsthead
\\hline
${headerCells} \\\\ \\hline
\\endhead
${rows.join('\n')}
\\end{longtable}
\\end{center}
\\end{document}
`;
}

async function buildAnswerKeyXlsxBlob(): Promise<Blob> {
  const maxLen = Math.max(...state.generatedExams.map((ex) => ex.items.length), 0);
  const header = ['Câu', 'Dạng', ...state.generatedExams.map((ex) => `Mã ${ex.code}`)];
  const ansRows: Array<Array<string | number>> = [header];
  const idRows: Array<Array<string | number>> = [header];
  for (let i = 0; i < maxLen; i++) {
    const sampleType = state.generatedExams[0].items[i]?.type || '';
    ansRows.push([i + 1, sampleType, ...state.generatedExams.map((ex) => ex.items[i]?.answer || '')]);
    idRows.push([i + 1, sampleType, ...state.generatedExams.map((ex) => ex.items[i]?.id || '')]);
  }
  const widths = [8, 10, ...state.generatedExams.map(() => 14)];
  return buildXlsxBlob([
    { name: 'Dap_an', rows: ansRows, colWidths: widths },
    { name: 'Ma_ID6', rows: idRows, colWidths: [8, 10, ...state.generatedExams.map(() => 16)] },
  ]);
}

export async function exportAnswerKeyXlsx(): Promise<void> {
  if (!state.generatedExams.length) {
    alert('Hãy bấm "🔀 Trộn & Bốc đề ngay" trước.');
    return;
  }
  try {
    const blob = await buildAnswerKeyXlsxBlob();
    triggerBlobDownload(blob, 'bang_dap_an.xlsx');
    showCompactStatus('✓ Đã xuất bảng đáp án Excel (.xlsx) gồm 2 sheet: Dap_an & Ma_ID6');
  } catch (err) {
    showCompactStatus('Lỗi xuất .xlsx: ' + (err instanceof Error ? err.message : String(err)), true);
  }
}

function buildBubbleSheetLatex(): string {
  const sample = state.generatedExams[0];
  const abcdCount = Math.max(sample.items.filter((i) => i.type === 'ABCD').length, 12);
  const tfCount = Math.max(sample.items.filter((i) => i.type === 'TF').length, 4);
  const tlnCount = Math.max(sample.items.filter((i) => i.type === 'TLN').length, 6);

  const abcdRows: string[] = [];
  for (let i = 1; i <= abcdCount; i++) {
    abcdRows.push(`${i} & \\cir{A} & \\cir{B} & \\cir{C} & \\cir{D} \\\\`);
  }
  const tfRows: string[] = [];
  for (let i = 1; i <= tfCount; i++) {
    tfRows.push(`\\multicolumn{3}{|c|}{\\textbf{Câu ${i}}} \\\\ \\hline`);
    ['a', 'b', 'c', 'd'].forEach((sub) => {
      tfRows.push(`${sub}) & \\cir{Đ} & \\cir{S} \\\\`);
    });
    tfRows.push('\\hline');
  }
  const tlnBoxes: string[] = [];
  for (let i = 1; i <= tlnCount; i++) {
    tlnBoxes.push(`\\begin{tabular}{|c|c|c|c|}\\hline \\multicolumn{4}{|c|}{\\textbf{Câu ${i}}}\\\\ \\hline \\rule{0pt}{16pt} & & & \\\\ \\hline\\end{tabular}`);
  }

  return `\\documentclass[11pt,a4paper]{article}
\\usepackage[utf8]{vietnam}
\\usepackage[top=1.2cm,bottom=1.2cm,left=1.2cm,right=1.2cm]{geometry}
\\usepackage{tikz}
\\usepackage{array}
\\newcommand{\\cir}[1]{\\tikz[baseline=-0.6ex]\\draw (0,0) circle (0.23cm) node{\\footnotesize #1};}
\\pagestyle{empty}
\\begin{document}
\\begin{center}
{\\Large\\bfseries PHIẾU TRẢ LỜI TRẮC NGHIỆM}\\\\[4pt]
\\textit{(Theo cấu trúc 3 phần — dùng cho bộ đề gồm ${state.generatedExams.length} mã đề)}
\\end{center}
\\vspace{0.3cm}
\\noindent\\begin{tabular}{|p{0.62\\textwidth}|p{0.32\\textwidth}|}
\\hline
Họ và tên: \\dotfill & \\textbf{Số báo danh:} \\dotfill \\\\[6pt]
Lớp: \\dotfill \\quad Ngày thi: \\dotfill & \\textbf{Mã đề thi:} \\framebox[1.8cm]{\\rule{0pt}{12pt}} \\\\[4pt]
\\hline
\\end{tabular}

\\vspace{0.4cm}
\\noindent\\textbf{PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn (${abcdCount} câu)}\\\\[6pt]
\\renewcommand{\\arraystretch}{1.45}
\\begin{tabular}{|c|cccc|}
\\hline
\\textbf{Câu} & A & B & C & D \\\\ \\hline
${abcdRows.join('\n')}
\\hline
\\end{tabular}

\\vspace{0.4cm}
\\noindent\\textbf{PHẦN II. Câu trắc nghiệm Đúng / Sai (${tfCount} câu)}\\\\[6pt]
\\renewcommand{\\arraystretch}{1.35}
\\begin{tabular}{|c|cc|}
\\hline
${tfRows.join('\n')}
\\end{tabular}

\\vspace{0.4cm}
\\noindent\\textbf{PHẦN III. Câu trắc nghiệm trả lời ngắn (${tlnCount} câu)}\\\\[6pt]
${tlnBoxes.join('\\quad ')}

\\end{document}
`;
}

export function exportBubbleSheetTex(): void {
  if (!state.generatedExams.length) {
    alert('Hãy bấm "🔀 Trộn & Bốc đề ngay" trước.');
    return;
  }
  downloadTex('phieu_to_trac_nghiem.tex', buildBubbleSheetLatex());
  showCompactStatus('✓ Đã tải phiếu tô trắc nghiệm (phieu_to_trac_nghiem.tex)');
}

/**
 * Export all shuffled exam codes into a complete .zip bundle:
 * one standalone .tex per code, combined .tex, answer keys (.csv, .tex, .xlsx),
 * printable bubble sheet (.tex), and ex_test.sty (when available).
 */
export async function exportExamsBundleZip(): Promise<void> {
  if (!state.generatedExams.length) {
    alert('Hãy bấm "🔀 Trộn & Bốc đề ngay" trước.');
    return;
  }
  try {
    showCompactStatus('📦 Đang đóng gói bộ mã đề (.zip)...');
    const mode = (document.getElementById('pdf-mode') as HTMLSelectElement | null)?.value || 'dethi';
    const preamble = buildFullMathPreamble(mode);
    const zip = new JSZip();

    let combined = `${preamble}\\begin{document}\n\n`;
    for (const ex of state.generatedExams) {
      const single = `${preamble}\\begin{document}
\\begin{center}
{\\Large\\bfseries ĐỀ KIỂM TRA - MÃ ĐỀ ${ex.code}}
\\end{center}
\\Opensolutionfile{ans}[ans/ans_${ex.code}]

${ex.items.map((q) => q.tex).join('\n\n')}

\\Closesolutionfile{ans}
\\end{document}
`;
      zip.file(`ma_de/de_ma_${ex.code}.tex`, single);
      combined += `% ============== MÃ ĐỀ ${ex.code} ==============\n\\begin{center}{\\Large\\bfseries ĐỀ KIỂM TRA - MÃ ĐỀ ${ex.code}}\\end{center}\n\\Opensolutionfile{ans}[ans/ans_${ex.code}]\n\n${ex.items.map((q) => q.tex).join('\n\n')}\n\n\\Closesolutionfile{ans}\n\\newpage\n\n`;
    }
    combined += '\\end{document}\n';
    zip.file('de_tong_hop.tex', combined);
    zip.file('bang_dap_an.csv', buildAnswerKeyCsvText());
    zip.file('bang_dap_an.tex', buildAnswerKeyLatexText());
    zip.file('bang_dap_an.xlsx', await buildAnswerKeyXlsxBlob());
    zip.file('phieu_to_trac_nghiem.tex', buildBubbleSheetLatex());

    let hasSty = false;
    try {
      const sty = await getExTestSty();
      zip.file('ex_test.sty', sty);
      zip.file('ma_de/ex_test.sty', sty);
      hasSty = true;
    } catch {
      // Optional
    }

    const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
    const filename = `bo_de_da_tron_${state.generatedExams.length}_ma.zip`;
    triggerBlobDownload(blob, filename);
    showCompactStatus(
      `✓ Đã tải ${filename} (${state.generatedExams.length} file đề riêng + CSV/TEX/XLSX + Phiếu tô${hasSty ? ' + ex_test.sty' : ''})`
    );
  } catch (err) {
    showCompactStatus('Lỗi đóng gói bộ đề: ' + (err instanceof Error ? err.message : String(err)), true);
  }
}

function buildExamLatex(examIndex: number): string {
  const mode = (document.getElementById('pdf-mode') as HTMLSelectElement | null)?.value || 'dethi';
  const targetExams = examIndex >= 0 ? [state.generatedExams[examIndex]] : state.generatedExams;
  let out = buildFullMathPreamble(mode) + '\\begin{document}\n';
  targetExams.forEach((ex) => {
    out += `
\\begin{center}
{\\Large\\bfseries ĐỀ KIỂM TRA - MÃ ĐỀ ${ex.code}}
\\end{center}
\\Opensolutionfile{ans}[ans/ans_${ex.code}]
`;
    out += ex.items.map((q) => q.tex).join('\n\n');
    out += `
\\Closesolutionfile{ans}
\\newpage
`;
  });
  out += `\\end{document}\n`;
  return out;
}

export async function compilePdfOnline(examIndex: number): Promise<void> {
  if (!state.generatedExams.length) {
    alert('Hãy bấm "🔀 Trộn & Bốc đề ngay" trước.');
    return;
  }
  const statusEl = document.getElementById('pdf-status');
  const btnAll = document.getElementById('btn-compile-all-pdf') as HTMLButtonElement | null;
  const previewBox = document.getElementById('pdf-preview-box');
  const filename =
    examIndex >= 0
      ? `de_thi_ma_${state.generatedExams[examIndex].code}.pdf`
      : 'de_thi_tong_hop.pdf';

  const compiler = getSavedTexCompiler();
  const backend = getSavedCompileBackend();

  if (btnAll) btnAll.disabled = true;
  if (statusEl) {
    statusEl.className = 'text-xs rounded-lg p-2.5 border bg-indigo-50 border-indigo-200 text-indigo-800';
    statusEl.textContent = `Đang biên dịch ${filename} (${compiler}, đầy đủ TikZ / tkz-tab / pgfplots / ex_test)...`;
    statusEl.classList.remove('hidden');
  }

  try {
    const texSource = buildExamLatex(examIndex);
    const result = await runLatexCompile({
      compiler,
      backend,
      projectKey: `matrix_exam_${filename}`,
      resources: [{ main: true, path: 'main.tex', content: texSource }],
    });

    if (lastMatrixPdfUrl) URL.revokeObjectURL(lastMatrixPdfUrl);
    lastMatrixPdfUrl = URL.createObjectURL(result.pdfBlob);

    const fnEl = document.getElementById('pdf-filename');
    if (fnEl) fnEl.textContent = filename;
    const iframe = document.getElementById('pdf-iframe') as HTMLIFrameElement | null;
    if (iframe) iframe.src = lastMatrixPdfUrl;
    const dl = document.getElementById('pdf-download-link') as HTMLAnchorElement | null;
    if (dl) {
      dl.href = lastMatrixPdfUrl;
      dl.download = filename;
    }
    previewBox?.classList.remove('hidden');
    previewBox?.scrollIntoView({ behavior: 'smooth', block: 'start' });

    const modeLabel = result.usedBackend === 'local' ? 'Máy cục bộ' : 'Online';
    if (statusEl) {
      statusEl.className = 'text-xs rounded-lg p-2.5 border bg-emerald-50 border-emerald-200 text-emerald-800';
      statusEl.textContent = `✓ Đã biên dịch thành công ${filename} (${modeLabel}, ${result.elapsedSec}s)! Xem trước ngay bên dưới hoặc bấm "Tải file PDF".`;
    }
  } catch (err) {
    if (statusEl) {
      statusEl.className = 'text-xs rounded-lg p-2.5 border bg-rose-50 border-rose-200 text-rose-800 whitespace-pre-wrap';
      const msg =
        err instanceof LatexCompileError
          ? err.parsed.summary +
            (err.parsed.items.length
              ? '\n' + err.parsed.items.map((it) => `• ${it.line ? `Dòng ${it.line}: ` : ''}${it.message}`).join('\n')
              : '')
          : err instanceof Error
            ? err.message
            : String(err);
      statusEl.textContent = `Lỗi biên dịch PDF: ${msg}`;
    }
  } finally {
    if (btnAll) btnAll.disabled = false;
  }
}
