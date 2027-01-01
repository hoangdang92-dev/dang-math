import JSZip from 'jszip';
import type { DuplicateMatch, QuestionItem } from '../types';
import { saveState, state } from '../state';
import { STORAGE_KEYS } from '../storage';
import { escapeAttr, escapeHtml } from '../utils';
import {
  buildSmartCatalogForQuestion,
  lookupId6Desc,
  parseId6,
  parseTexQuestions,
  patchIdInTex,
} from './id6';
import { latexToLiveHtml, renderMath } from './latexPreview';
import { showBanner, showCompactStatus, updateBadges } from './ui';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

export function saveApiKey(): void {
  const inp = document.getElementById('gemini-api-key') as HTMLInputElement | null;
  const k = inp?.value.trim() || '';
  localStorage.setItem(STORAGE_KEYS.apiKey, k);
  showBanner('success', k ? 'Đã lưu Gemini API Key vào trình duyệt.' : 'Đã xóa API Key.');
}

export function saveModel(): void {
  const sel = document.getElementById('gemini-model') as HTMLSelectElement | null;
  if (sel) localStorage.setItem(STORAGE_KEYS.model, sel.value);
}

export function getSavedApiKey(): string {
  const inp = document.getElementById('gemini-api-key') as HTMLInputElement | null;
  return inp?.value.trim() || localStorage.getItem(STORAGE_KEYS.apiKey) || '';
}

export function getPreferredModel(): string {
  const sel = document.getElementById('gemini-model') as HTMLSelectElement | null;
  return sel?.value || DEFAULT_GEMINI_MODEL;
}

export async function callGeminiWithFallback(
  apiKey: string,
  preferredModel: string,
  parts: Array<Record<string, unknown>>
): Promise<{ parsed: Record<string, unknown>; usedModel: string }> {
  const candidates = [preferredModel, 'gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash'].filter(
    (v, i, a) => v && a.indexOf(v) === i
  );
  let lastErr: unknown = null;
  for (const model of candidates) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: { responseMimeType: 'application/json' },
          }),
        }
      );
      const data = await res.json();
      if (data.error) throw new Error(`[${model}] ${data.error.message}`);
      const rawJson = data.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
      return { parsed: JSON.parse(rawJson) as Record<string, unknown>, usedModel: model };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Không thể kết nối tới bất kỳ model Gemini nào.');
}

// ===== Duplicate Detection Helpers (with memoized n-gram cache) =====
const normCache = new WeakMap<QuestionItem, { norm: string; grams: Set<string>; tex: string }>();

export function normalizeForDuplicate(tex: string): string {
  let s = String(tex || '');
  s = s.replace(/(^|[^\\])%[^\n]*/g, '$1');
  const lgIdx = s.indexOf('\\loigiai');
  if (lgIdx !== -1) s = s.slice(0, lgIdx);
  s = s.replace(/\\begin\{(ex|bt|vd|cau)\}|\\end\{(ex|bt|vd|cau)\}/g, ' ');
  s = s.replace(/\\choice(TF)?|\\True\b|\\shortans(?:\[[^\]]*\])?/g, ' ');
  s = s.replace(/\\(textbf|textit|underline|emph|displaystyle|limits|left|right)\b/g, ' ');
  s = s.toLowerCase().replace(/[\s{}()[\],.;:!?-]+/g, ' ').trim();
  return s;
}

export function buildNgrams(str: string, n = 3): Set<string> {
  const compact = str.replace(/\s+/g, ' ');
  const set = new Set<string>();
  if (compact.length < n) {
    if (compact) set.add(compact);
    return set;
  }
  for (let i = 0; i <= compact.length - n; i++) {
    set.add(compact.slice(i, i + n));
  }
  return set;
}

export function getCachedNorm(item: QuestionItem): { norm: string; grams: Set<string> } {
  const cached = normCache.get(item);
  if (cached && cached.tex === item.tex) return cached;
  const norm = normalizeForDuplicate(item.tex);
  const entry = { norm, grams: buildNgrams(norm, 3), tex: item.tex };
  normCache.set(item, entry);
  return entry;
}

export function calcSimilarity(
  normA: string,
  gramsA: Set<string>,
  normB: string,
  gramsB: Set<string>
): number {
  if (!normA || !normB) return 0;
  if (normA === normB) return 1.0;
  const lenRatio = Math.min(normA.length, normB.length) / Math.max(normA.length, normB.length);
  if (lenRatio < 0.45) return 0;
  let inter = 0;
  const small = gramsA.size <= gramsB.size ? gramsA : gramsB;
  const big = gramsA.size <= gramsB.size ? gramsB : gramsA;
  for (const g of small) {
    if (big.has(g)) inter++;
  }
  const union = gramsA.size + gramsB.size - inter;
  return union ? inter / union : 0;
}

export function scanStagingDuplicates(): void {
  if (!state.staging.length) {
    showCompactStatus('Hàng chờ đang trống');
    return;
  }
  const threshold = parseFloat(
    (document.getElementById('dup-threshold') as HTMLSelectElement | null)?.value || '0.72'
  );
  const scope = (document.getElementById('dup-scope') as HTMLSelectElement | null)?.value || 'both';

  const stNorms = state.staging.map(getCachedNorm);
  const bankNorms = scope === 'both' || scope === 'bank' ? state.bank.map(getCachedNorm) : [];

  let dupCount = 0;
  for (let i = 0; i < state.staging.length; i++) {
    delete state.staging[i].dupInfo;
    let bestScore = 0;
    let bestMatch: DuplicateMatch | null = null;

    if (scope === 'both' || scope === 'staging') {
      for (let j = 0; j < i; j++) {
        const sc = calcSimilarity(stNorms[i].norm, stNorms[i].grams, stNorms[j].norm, stNorms[j].grams);
        if (sc >= threshold && sc > bestScore) {
          bestScore = sc;
          bestMatch = {
            score: Math.round(sc * 100),
            targetScope: 'staging',
            targetIndex: j,
            targetId: state.staging[j].id,
            targetSource: state.staging[j].source || '',
            targetLabel: `Hàng chờ #${j + 1} (${state.staging[j].id})`,
            targetTex: state.staging[j].tex || '',
            preview: (state.staging[j].tex || '').replace(/\s+/g, ' ').slice(0, 140),
          };
        }
      }
    }

    if (scope === 'both' || scope === 'bank') {
      for (let b = 0; b < state.bank.length; b++) {
        const sc = calcSimilarity(stNorms[i].norm, stNorms[i].grams, bankNorms[b].norm, bankNorms[b].grams);
        if (sc >= threshold && sc > bestScore) {
          bestScore = sc;
          bestMatch = {
            score: Math.round(sc * 100),
            targetScope: 'bank',
            targetIndex: b,
            targetId: state.bank[b].id,
            targetSource: state.bank[b].source || '',
            targetLabel: `Ngân hàng #${b + 1} (${state.bank[b].id})`,
            targetTex: state.bank[b].tex || '',
            preview: (state.bank[b].tex || '').replace(/\s+/g, ' ').slice(0, 140),
          };
        }
      }
    }

    if (bestMatch) {
      state.staging[i].dupInfo = bestMatch;
      dupCount++;
    }
  }

  const sumEl = document.getElementById('dup-scan-summary');
  if (sumEl) {
    sumEl.textContent =
      dupCount > 0
        ? `Tìm thấy ${dupCount}/${state.staging.length} câu trùng hoặc gần giống (≥ ${Math.round(threshold * 100)}%).`
        : `✓ Không phát hiện câu trùng lặp (ngưỡng ${Math.round(threshold * 100)}%).`;
  }
  saveState();
  renderStaging();
  showCompactStatus(dupCount > 0 ? `⚠ Tìm thấy ${dupCount} câu trùng` : '✓ Không có câu trùng');
}

export function dismissDuplicateFlag(idx: number): void {
  if (!state.staging[idx]) return;
  delete state.staging[idx].dupInfo;
  saveState();
  renderStaging();
  showCompactStatus('✓ Đã giữ câu này (bỏ đánh dấu trùng)');
}

export function removeStagingDuplicates(): void {
  const dupCount = state.staging.filter((q) => q.dupInfo).length;
  if (!dupCount) return;
  if (!confirm(`Xóa ${dupCount} câu bị đánh dấu trùng / gần giống khỏi hàng chờ?`)) return;
  state.staging = state.staging.filter((q) => !q.dupInfo);
  saveState();
  updateBadges();
  renderStaging();
  const sumEl = document.getElementById('dup-scan-summary');
  if (sumEl) sumEl.textContent = `✓ Đã xóa ${dupCount} câu trùng.`;
  showCompactStatus(`✓ Đã lọc bỏ ${dupCount} câu trùng`);
}

export interface ExtractedTexResult {
  entries: Array<{ name: string; text: string }>;
  scannedCount: number;
  skippedCount: number;
  failedFiles: string[];
}

type FileWithRelPath = File & { _relPath?: string };

interface FsEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
  file?: (cb: (f: File) => void, err?: (e: unknown) => void) => void;
  createReader?: () => { readEntries: (cb: (entries: FsEntryLike[]) => void, err?: (e: unknown) => void) => void };
}

async function readEntryRecursive(entry: FsEntryLike, out: FileWithRelPath[]): Promise<void> {
  if (entry.isFile && entry.file) {
    await new Promise<void>((resolve) => {
      entry.file!(
        (f) => {
          const tagged = f as FileWithRelPath;
          tagged._relPath = entry.fullPath.replace(/^\/+/, '') || f.name;
          out.push(tagged);
          resolve();
        },
        () => resolve()
      );
    });
    return;
  }
  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    const readBatch = (): Promise<FsEntryLike[]> =>
      new Promise((resolve) => {
        reader.readEntries(
          (list) => resolve(list || []),
          () => resolve([])
        );
      });
    let batch = await readBatch();
    while (batch.length > 0) {
      for (const child of batch) {
        await readEntryRecursive(child, out);
      }
      batch = await readBatch();
    }
  }
}

/**
 * Recursively collect files when the user drags and drops either files or entire folders.
 */
export async function readDroppedFilesRecursive(dt: DataTransfer | null): Promise<FileWithRelPath[]> {
  if (!dt) return [];
  const items = dt.items ? Array.from(dt.items) : [];
  const hasEntryApi = items.some((it) => typeof (it as DataTransferItem & { webkitGetAsEntry?: () => unknown }).webkitGetAsEntry === 'function');
  if (hasEntryApi && items.length > 0) {
    const collected: FileWithRelPath[] = [];
    for (const item of items) {
      if (item.kind !== 'file') continue;
      const entry = (item as DataTransferItem & { webkitGetAsEntry?: () => FsEntryLike | null }).webkitGetAsEntry?.();
      if (entry) {
        await readEntryRecursive(entry, collected);
      } else {
        const f = item.getAsFile();
        if (f) collected.push(f);
      }
    }
    if (collected.length > 0) return collected;
  }
  return dt.files ? Array.from(dt.files) : [];
}

export async function extractTexEntriesDetailed(
  fileList: FileList | File[]
): Promise<ExtractedTexResult> {
  const files = Array.from(fileList) as FileWithRelPath[];
  const entries: Array<{ name: string; text: string }> = [];
  const failedFiles: string[] = [];
  let scannedCount = 0;
  let skippedCount = 0;

  for (const file of files) {
    const relPath = file._relPath || file.webkitRelativePath || file.name;
    if (/^__MACOSX\/|\/__MACOSX\/|\/\.DS_Store$|^\.DS_Store$|\/Thumbs\.db$|^Thumbs\.db$|\/\.git\//i.test(relPath)) {
      continue;
    }
    scannedCount++;

    if (/\.zip$/i.test(file.name)) {
      try {
        const zip = await JSZip.loadAsync(file);
        const zipNames = Object.keys(zip.files).sort();
        for (const zName of zipNames) {
          const zObj = zip.files[zName];
          if (zObj.dir) continue;
          if (/^__MACOSX\/|\/\.|^\./i.test(zName)) continue;
          if (!/\.(tex|txt)$/i.test(zName)) continue;
          try {
            const text = await zObj.async('string');
            entries.push({ name: `${relPath}/${zName}`, text });
          } catch {
            failedFiles.push(`${relPath}/${zName}`);
          }
        }
      } catch (err) {
        console.warn('Lỗi đọc file ZIP:', relPath, err);
        failedFiles.push(relPath);
      }
    } else if (
      /\.(tex|txt)$/i.test(file.name) ||
      (!file.name.includes('.') && file.type && file.type.startsWith('text/'))
    ) {
      try {
        const text = await file.text();
        entries.push({ name: relPath, text });
      } catch (err) {
        console.warn('Lỗi đọc file text:', relPath, err);
        failedFiles.push(relPath);
      }
    } else {
      skippedCount++;
    }
  }
  return { entries, scannedCount, skippedCount, failedFiles };
}

export async function extractTexEntriesFromFiles(
  fileList: FileList | File[]
): Promise<Array<{ name: string; text: string }>> {
  return (await extractTexEntriesDetailed(fileList)).entries;
}

export async function handleStagingFiles(fileList: FileList | File[] | null): Promise<void> {
  if (!fileList || !fileList.length) return;
  const f1 = document.getElementById('ai-file-input') as HTMLInputElement | null;
  const f2 = document.getElementById('ai-folder-input') as HTMLInputElement | null;
  showCompactStatus('📂 Đang đọc file / thư mục...');
  try {
    const { entries, scannedCount, skippedCount, failedFiles } = await extractTexEntriesDetailed(fileList);
    let totalFound = 0;
    for (const ent of entries) {
      const parsed = parseTexQuestions(ent.text, ent.name);
      totalFound += parsed.length;
      for (const q of parsed) state.staging.push(q);
    }
    saveState();
    updateBadges();
    renderStaging();
    if (totalFound > 0) {
      const extra = skippedCount > 0 ? `, bỏ qua ${skippedCount} file khác` : '';
      const errNote = failedFiles.length > 0 ? `, ${failedFiles.length} lỗi đọc` : '';
      showCompactStatus(`✓ +${totalFound} câu vào Hàng chờ (${entries.length} file${extra}${errNote})`);
    } else {
      showCompactStatus(
        entries.length === 0
          ? `Không thấy file .tex/.txt/.zip (đã quét ${scannedCount} file)`
          : `Không thấy \\begin{ex|bt|vd|cau} trong ${entries.length} file`,
        true
      );
    }
  } catch (err) {
    console.error('[aiAudit] handleStagingFiles error:', err);
    showCompactStatus('Lỗi nạp thư mục: ' + (err instanceof Error ? err.message : String(err)), true);
  } finally {
    if (f1) f1.value = '';
    if (f2) f2.value = '';
  }
}

export function clearStagingQueue(): void {
  if (!state.staging.length) return;
  if (!confirm('Xóa toàn bộ câu hỏi trong hàng chờ kiểm duyệt?')) return;
  state.staging = [];
  saveState();
  updateBadges();
  renderStaging();
}

export function moveBankToStaging(onRenderBank?: () => void): void {
  if (!state.bank.length) return;
  state.staging.push(...state.bank);
  state.bank = [];
  saveState();
  updateBadges();
  onRenderBank?.();
  renderStaging();
}

export function applyAllStagingToBank(onRenderBank?: () => void): void {
  if (!state.staging.length) return;
  state.staging.forEach((item) => {
    const finalId = (item.aiSuggestedId || item.id).trim().toUpperCase();
    const patched = patchIdInTex(item.tex, item.id, finalId);
    const info = parseId6(patched);
    state.bank.push({
      ...item,
      tex: patched,
      id: info.full,
      chapter: info.chapter,
      lesson: info.lesson,
      level: info.level,
    });
  });
  state.staging = [];
  saveState();
  updateBadges();
  onRenderBank?.();
  renderStaging();
  showBanner('success', 'Đã áp dụng ID, nhập tất cả vào Ngân hàng và tự động lưu.');
}

export async function runAiAudit(): Promise<void> {
  const apiKey = getSavedApiKey();
  if (!apiKey) {
    alert('Vui lòng mở mục "⚙ Cài đặt" ở góc trên bên phải để nhập Gemini API Key trước!');
    return;
  }
  if (!state.staging.length) {
    alert('Hàng chờ đang trống. Hãy nạp file với tùy chọn "Gửi qua hàng chờ Kiểm duyệt AI" hoặc đưa ngân hàng sang kiểm duyệt lại.');
    return;
  }

  const preferredModel = getPreferredModel();
  const btn = document.getElementById('btn-run-ai') as HTMLButtonElement | null;
  const prog = document.getElementById('ai-progress');
  if (btn) btn.disabled = true;

  for (let i = 0; i < state.staging.length; i++) {
    const item = state.staging[i];
    if (prog) prog.textContent = `Đang kiểm tra câu ${i + 1}/${state.staging.length}...`;
    item.aiStatus = 'loading';
    renderStaging();

    const gradeHint =
      (document.getElementById('ai-grade-hint') as HTMLSelectElement | null)?.value || 'auto';
    try {
      const curDesc = lookupId6Desc(item.id);
      const refList = await buildSmartCatalogForQuestion(gradeHint, item);
      const prompt = `Bạn là tổ trưởng chuyên môn Toán cực kỳ am hiểu chuẩn phân loại ID6 (Nhóm Toán & LaTeX, CT GDPT 2018).
QUY TẮC CẤU TRÚC ID6: [Lớp][Phân môn][Chương][Mức độ][Bài]-[Dạng]
- Lớp: 6=Toán 6, 7=Toán 7, 8=Toán 8, 9=Toán 9, 0=Toán 10, 1=Toán 11, 2=Toán 12.
- Mức độ tư duy (thay vào dấu ?):
  + N (Nhận biết): Nhớ định nghĩa, nhận dạng trực tiếp, đọc bảng/đồ thị, áp dụng 1 công thức duy nhất không biến đổi.
  + H (Thông hiểu): Biến đổi 1-2 bước cơ bản, giải bài toán mẫu quen thuộc, tính toán trực tiếp có điều kiện đơn giản.
  + V (Vận dụng): Kết hợp nhiều kiến thức/bước biến đổi, bài toán thực tế có lập mô hình, bài toán có tham số cơ bản.
  + C (Vận dụng cao): Cực trị khó, tham số phức tạp, chứng minh hình học nâng cao, tổng hợp nhiều chuyên đề hoặc bài HSG.

NHIỆM VỤ BẮT BUỘC:
1. Đọc kỹ đề bài và lời giải (nếu có) để xác định chính xác kiến thức toán học cốt lõi, bài học, dạng toán và mức độ N/H/V/C.
2. CHỌN CHÍNH XÁC MỘT MÃ có trong "DANH MỤC ID6 CHUẨN" bên dưới (thay dấu ? bằng N/H/V/C). Tuyệt đối KHÔNG tự bịa mã ngoài danh mục nếu câu hỏi thuộc lớp 6, 7, 8, 9, 10, 11, 12.
3. So sánh với "ID hiện tại":
   - Chỉ trả về is_valid = true nếu ID hiện tại đã đúng cả Chương, Bài, Dạng và Mức độ hợp lý.
   - Nếu sai Chương, sai Bài, sai Dạng, sai Mức độ rõ rệt, hoặc chưa gắn ID -> trả về is_valid = false và điền mã đúng vào suggested_id.

Trả về DUY NHẤT 1 đối tượng JSON hợp lệ (không bọc markdown):
{"topic_analysis": "phân tích ngắn kiến thức & mức độ", "is_valid": boolean, "suggested_id": "MÃ_ID6", "reason": "giải thích ngắn gọn vì sao đúng hoặc cần sửa"}

ID hiện tại: ${item.id}${curDesc ? ' (' + curDesc + ')' : ' (Chưa gắn ID hoặc không khớp danh mục)'}
DANH MỤC ID6 CHUẨN:
${refList}

NỘI DUNG CÂU HỎI LATEX:
${item.tex}`;

      const { parsed, usedModel } = await callGeminiWithFallback(apiKey, preferredModel, [
        { text: prompt },
      ]);
      const sugId = String(parsed.suggested_id || item.id)
        .replace(/\s+/g, '')
        .toUpperCase();
      const sugDesc = lookupId6Desc(sugId);
      const isKnownGrade = sugId && /[0126789]/.test(sugId[0]);
      const outOfCatalogNote = isKnownGrade && !sugDesc ? ' [⚠ Mã ngoài danh mục chuẩn]' : '';

      item.aiStatus = parsed.is_valid && sugId === item.id ? 'ok' : 'fix';
      item.aiSuggestedId = sugId;
      const descTag = sugDesc ? ` → ${sugDesc}` : '';
      item.aiReason = `${String(parsed.reason || parsed.topic_analysis || '')}${descTag}${outOfCatalogNote} (${usedModel})`;
    } catch (err) {
      item.aiStatus = 'error';
      item.aiReason = err instanceof Error ? err.message : 'Lỗi kết nối API';
    }
    saveState();
    renderStaging();
  }

  if (prog) prog.textContent = `Hoàn tất kiểm tra ${state.staging.length} câu!`;
  if (btn) btn.disabled = false;
}

function renderStagingContentBox(tex: string, pretty: boolean): string {
  if (pretty) {
    return `<div class="live-paper !p-3 !min-h-0 !shadow-none !border-slate-200 max-h-72 overflow-y-auto text-[13.5px]">${latexToLiveHtml(tex, false)}</div>`;
  }
  return `<pre class="text-xs mono bg-slate-50 border border-slate-200 rounded-lg p-2.5 max-h-72 overflow-auto whitespace-pre-wrap break-words">${escapeHtml(tex)}</pre>`;
}

export function renderStaging(): void {
  const el = document.getElementById('staging-list');
  if (!el) return;
  const dupCount = state.staging.filter((q) => q.dupInfo).length;
  const btnRem = document.getElementById('btn-remove-dups');
  const dupBadge = document.getElementById('dup-count-badge');
  if (btnRem && dupBadge) {
    dupBadge.textContent = String(dupCount);
    btnRem.classList.toggle('hidden', dupCount === 0);
  }

  if (!state.staging.length) {
    el.innerHTML =
      '<div class="bg-white rounded-xl border border-dashed p-8 text-center text-sm text-slate-400">Hàng chờ kiểm duyệt đang trống. Hãy tải file .tex ở ô trên hoặc đưa từ Ngân hàng sang.</div>';
    return;
  }

  const onlyDups = !!(document.getElementById('chk-only-dups') as HTMLInputElement | null)?.checked;
  const prettyMode = !!(document.getElementById('chk-dup-pretty') as HTMLInputElement | null)?.checked;
  const rows = state.staging
    .map((item, idx) => ({ item, idx }))
    .filter((r) => !onlyDups || !!r.item.dupInfo);

  if (!rows.length) {
    el.innerHTML =
      '<div class="bg-white rounded-xl border border-dashed p-8 text-center text-sm text-slate-400">Không có câu trùng lặp nào trong hàng chờ.</div>';
    return;
  }

  el.innerHTML = rows
    .map(({ item, idx }) => {
      if (item.dupInfo) {
        const matchedTex = item.dupInfo.targetTex || item.dupInfo.preview || '';
        return `
        <div class="bg-white rounded-xl border-2 border-rose-300 bg-rose-50/20 p-3 shadow-sm space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-rose-200/70 text-xs">
            <div class="flex flex-wrap items-center gap-2">
              <span class="px-2 py-0.5 rounded-full bg-rose-600 text-white font-bold">⚠ Trùng ${item.dupInfo.score}%</span>
              <span class="font-semibold text-slate-800">Câu #${idx + 1}</span>
              <span class="px-2 py-0.5 rounded bg-slate-100 mono">ID: ${escapeHtml(item.id)}</span>
              <span class="text-slate-400">→</span>
              <input type="text" value="${escapeAttr(item.aiSuggestedId || item.id)}" onchange="updateStagingSuggestedId(${idx}, this.value)" class="w-28 px-2 py-0.5 border rounded mono font-semibold text-indigo-700" />
              ${item.aiStatus === 'ok' ? '<span class="text-emerald-700 font-medium">✓ Khớp</span>' : ''}
              ${item.aiStatus === 'fix' ? '<span class="text-amber-700 font-medium">⚠ Đề xuất sửa</span>' : ''}
            </div>
            <div class="flex items-center gap-1.5">
              <button onclick="dismissDuplicateFlag(${idx})" class="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 font-medium" title="Không phải trùng, giữ lại câu này">✓ Giữ câu này</button>
              <button onclick="removeStagingItem(${idx})" class="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-medium">🗑 Xóa câu trùng</button>
            </div>
          </div>
          ${item.aiReason && item.aiStatus !== 'error' ? `<p class="text-xs text-slate-600"><b>Nhận xét AI:</b> ${escapeHtml(item.aiReason)}</p>` : ''}
          <div class="grid grid-cols-1 lg:grid-cols-2 gap-3 items-stretch">
            <div class="flex flex-col space-y-1.5">
              <div class="flex items-center justify-between text-[11px] px-2 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 font-semibold">
                <span>📄 Câu đang duyệt (Hàng chờ #${idx + 1})</span>
                <span class="font-normal opacity-80 truncate max-w-[160px]">${escapeHtml(item.source || '')}</span>
              </div>
              ${renderStagingContentBox(item.tex, prettyMode)}
            </div>
            <div class="flex flex-col space-y-1.5">
              <div class="flex items-center justify-between text-[11px] px-2 py-1 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-800 font-semibold">
                <span>📌 Câu gốc đối chiếu (${escapeHtml(item.dupInfo.targetLabel)})</span>
                <span class="font-normal opacity-80 truncate max-w-[160px]">${escapeHtml(item.dupInfo.targetSource || '')}</span>
              </div>
              ${renderStagingContentBox(matchedTex, prettyMode)}
            </div>
          </div>
        </div>`;
      }

      return `
      <div class="bg-white rounded-xl border p-3 shadow-sm ${item.aiStatus === 'fix' ? 'border-amber-300 bg-amber-50/30' : item.aiStatus === 'ok' ? 'border-emerald-200' : 'border-slate-200'}">
        <div class="flex flex-wrap items-center justify-between gap-2 mb-2 text-xs">
          <div class="flex flex-wrap items-center gap-2">
            <span class="font-semibold">Câu ${idx + 1}</span>
            <span class="px-2 py-0.5 rounded bg-slate-100 mono">ID cũ: ${escapeHtml(item.id)}</span>
            <span class="text-slate-400">→</span>
            <input type="text" value="${escapeAttr(item.aiSuggestedId || item.id)}" onchange="updateStagingSuggestedId(${idx}, this.value)" class="w-28 px-2 py-0.5 border rounded mono font-semibold text-indigo-700" />
            ${item.aiStatus === 'ok' ? '<span class="text-emerald-700 font-medium">✓ Khớp</span>' : ''}
            ${item.aiStatus === 'fix' ? '<span class="text-amber-700 font-medium">⚠ Đề xuất sửa</span>' : ''}
            ${item.aiStatus === 'loading' ? '<span class="text-indigo-600">Đang kiểm tra...</span>' : ''}
            ${item.aiStatus === 'error' ? `<span class="text-rose-600">Lỗi: ${escapeHtml(item.aiReason)}</span>` : ''}
          </div>
          <button onclick="removeStagingItem(${idx})" class="text-rose-600 hover:underline font-medium">Bỏ qua</button>
        </div>
        ${item.aiReason && item.aiStatus !== 'error' ? `<p class="text-xs text-slate-600 mb-2"><b>Nhận xét AI:</b> ${escapeHtml(item.aiReason)}</p>` : ''}
        ${renderStagingContentBox(item.tex, prettyMode)}
      </div>`;
    })
    .join('');

  if (prettyMode) renderMath(el);
}

export function updateStagingSuggestedId(idx: number, val: string): void {
  if (!state.staging[idx]) return;
  state.staging[idx].aiSuggestedId = val.toUpperCase();
  saveState();
}

export function removeStagingItem(idx: number): void {
  state.staging.splice(idx, 1);
  saveState();
  updateBadges();
  renderStaging();
}
