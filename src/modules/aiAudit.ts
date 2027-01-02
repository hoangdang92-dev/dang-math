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

// ===== Duplicate Detection Helpers (fast Uint32Array + bottom-k MinHash inverted index) =====
const normTextCache = new WeakMap<QuestionItem, { norm: string; tex: string }>();
const normCache = new WeakMap<QuestionItem, { norm: string; grams: Set<string>; tex: string }>();
const hashCache = new WeakMap<QuestionItem, { norm: string; hashes: Uint32Array; tex: string }>();

let dupScanCancelled = false;
let isDupScanning = false;

export function stopDuplicateScan(): void {
  dupScanCancelled = true;
}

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

export function getNormalizedTextCached(item: QuestionItem): string {
  const c = normTextCache.get(item);
  if (c && c.tex === item.tex) return c.norm;
  const norm = normalizeForDuplicate(item.tex);
  normTextCache.set(item, { norm, tex: item.tex });
  return norm;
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
  const norm = getNormalizedTextCached(item);
  const entry = { norm, grams: buildNgrams(norm, 3), tex: item.tex };
  normCache.set(item, entry);
  return entry;
}

/**
 * Compact sorted unique FNV-1a 32-bit 3-gram hashes (uses ~20x less RAM than Set<string>).
 */
function buildSortedTrigramHashes(norm: string): Uint32Array {
  const len = norm.length;
  if (!len) return new Uint32Array(0);
  if (len < 3) {
    let h = 2166136261;
    for (let i = 0; i < len; i++) {
      h ^= norm.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return new Uint32Array([h >>> 0]);
  }
  const maxGrams = len - 2;
  const tmp = new Uint32Array(maxGrams);
  for (let i = 0; i < maxGrams; i++) {
    let h = 2166136261;
    h ^= norm.charCodeAt(i);
    h = Math.imul(h, 16777619);
    h ^= norm.charCodeAt(i + 1);
    h = Math.imul(h, 16777619);
    h ^= norm.charCodeAt(i + 2);
    h = Math.imul(h, 16777619);
    tmp[i] = h >>> 0;
  }
  tmp.sort();
  // Deduplicate in-place
  let w = 1;
  for (let r = 1; r < maxGrams; r++) {
    if (tmp[r] !== tmp[w - 1]) tmp[w++] = tmp[r];
  }
  return w === maxGrams ? tmp : tmp.slice(0, w);
}

function getCachedHashSig(item: QuestionItem): { norm: string; hashes: Uint32Array } {
  const c = hashCache.get(item);
  if (c && c.tex === item.tex) return c;
  const norm = getNormalizedTextCached(item);
  const hashes = buildSortedTrigramHashes(norm);
  const entry = { norm, hashes, tex: item.tex };
  hashCache.set(item, entry);
  return entry;
}

/**
 * Exact Jaccard similarity on two sorted unique Uint32Array hash lists (two-pointer linear merge).
 */
function calcSortedHashJaccard(a: Uint32Array, b: Uint32Array): number {
  const na = a.length;
  const nb = b.length;
  if (!na || !nb) return 0;
  let i = 0;
  let j = 0;
  let inter = 0;
  while (i < na && j < nb) {
    const va = a[i];
    const vb = b[j];
    if (va === vb) {
      inter++;
      i++;
      j++;
    } else if (va < vb) {
      i++;
    } else {
      j++;
    }
  }
  const union = na + nb - inter;
  return union ? inter / union : 0;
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

const MINHASH_K = 24;
const MAX_POSTING_BUCKET = 250;

/**
 * Add bottom-k MinHash signatures (the smallest K sorted hashes) to an inverted index.
 * For Jaccard >= 0.60, sharing >= 2 of 24 bottom-k hashes has recall > 99.999%.
 */
function indexAddMinHash(index: Map<number, number[]>, hashes: Uint32Array, docIdx: number): void {
  const limit = Math.min(hashes.length, MINHASH_K);
  for (let k = 0; k < limit; k++) {
    const h = hashes[k];
    let bucket = index.get(h);
    if (!bucket) {
      index.set(h, [docIdx]);
    } else if (bucket.length < MAX_POSTING_BUCKET) {
      bucket.push(docIdx);
    }
  }
}

function queryMinHashCandidates(
  index: Map<number, number[]>,
  hashes: Uint32Array,
  minHits = 2
): number[] {
  const counts = new Map<number, number>();
  const limit = Math.min(hashes.length, MINHASH_K);
  for (let k = 0; k < limit; k++) {
    const bucket = index.get(hashes[k]);
    if (!bucket || bucket.length >= MAX_POSTING_BUCKET) continue;
    for (let b = 0; b < bucket.length; b++) {
      const id = bucket[b];
      counts.set(id, (counts.get(id) || 0) + 1);
    }
  }
  const out: number[] = [];
  for (const [id, c] of counts) {
    if (c >= minHits) out.push(id);
  }
  return out;
}

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0));
}

export async function scanStagingDuplicates(): Promise<void> {
  if (isDupScanning) return;
  if (!state.staging.length) {
    showCompactStatus('Hàng chờ đang trống');
    return;
  }

  const threshold = parseFloat(
    (document.getElementById('dup-threshold') as HTMLSelectElement | null)?.value || '0.72'
  );
  const scope = (document.getElementById('dup-scope') as HTMLSelectElement | null)?.value || 'both';
  const sumEl = document.getElementById('dup-scan-summary');
  const stopBtn = document.getElementById('btn-stop-dup-scan');
  const scanBtn = document.getElementById('btn-scan-dups') as HTMLButtonElement | null;

  isDupScanning = true;
  dupScanCancelled = false;
  if (stopBtn) stopBtn.classList.remove('hidden');
  if (scanBtn) scanBtn.disabled = true;

  const tStart = performance.now();
  let lastYield = tStart;
  let dupCount = 0;

  try {
    const stCount = state.staging.length;
    const bankCount = scope === 'both' || scope === 'bank' ? state.bank.length : 0;

    // 1. Precompute lightweight normalized text & Uint32Array signatures (chunked)
    const stSigs: Array<{ norm: string; hashes: Uint32Array }> = new Array(stCount);
    for (let i = 0; i < stCount; i++) {
      if (dupScanCancelled) break;
      delete state.staging[i].dupInfo;
      stSigs[i] = getCachedHashSig(state.staging[i]);
      if (performance.now() - lastYield > 24) {
        if (sumEl) sumEl.textContent = `Đang lập chỉ mục Hàng chờ (${i + 1}/${stCount})...`;
        await yieldToUi();
        lastYield = performance.now();
      }
    }

    const bankExact = new Map<string, number>();
    const bankIndex = new Map<number, number[]>();
    const bankSigs: Array<{ norm: string; hashes: Uint32Array }> = new Array(bankCount);

    for (let b = 0; b < bankCount; b++) {
      if (dupScanCancelled) break;
      const sig = getCachedHashSig(state.bank[b]);
      bankSigs[b] = sig;
      if (sig.norm && !bankExact.has(sig.norm)) bankExact.set(sig.norm, b);
      if (threshold < 0.98) indexAddMinHash(bankIndex, sig.hashes, b);
      if (performance.now() - lastYield > 24) {
        if (sumEl) sumEl.textContent = `Đang lập chỉ mục Ngân hàng (${b + 1}/${bankCount})...`;
        await yieldToUi();
        lastYield = performance.now();
      }
    }

    // 2. Incrementally index staging items as we scan them (avoid duplicate self-pairs)
    const stExact = new Map<string, number>();
    const stIndex = new Map<number, number[]>();

    for (let i = 0; i < stCount; i++) {
      if (dupScanCancelled) break;
      const sigI = stSigs[i];
      if (!sigI?.norm) continue;
      let bestScore = 0;
      let bestMatch: DuplicateMatch | null = null;
      const lenI = sigI.norm.length;

      // Exact fast path (O(1))
      if ((scope === 'both' || scope === 'staging') && stExact.has(sigI.norm)) {
        const j = stExact.get(sigI.norm)!;
        bestScore = 1;
        bestMatch = {
          score: 100,
          targetScope: 'staging',
          targetIndex: j,
          targetId: state.staging[j].id,
          targetSource: state.staging[j].source || '',
          targetLabel: `Hàng chờ #${j + 1} (${state.staging[j].id})`,
          targetTex: '',
          preview: (state.staging[j].tex || '').replace(/\s+/g, ' ').slice(0, 140),
        };
      } else if ((scope === 'both' || scope === 'bank') && bankExact.has(sigI.norm)) {
        const b = bankExact.get(sigI.norm)!;
        bestScore = 1;
        bestMatch = {
          score: 100,
          targetScope: 'bank',
          targetIndex: b,
          targetId: state.bank[b].id,
          targetSource: state.bank[b].source || '',
          targetLabel: `Ngân hàng #${b + 1} (${state.bank[b].id})`,
          targetTex: '',
          preview: (state.bank[b].tex || '').replace(/\s+/g, ' ').slice(0, 140),
        };
      }

      // Near-duplicate MinHash inverted-index lookup (only if not exact 100% match)
      if (bestScore < 1 && threshold < 0.98) {
        const minHits = sigI.hashes.length < 8 ? 1 : 2;
        if (scope === 'both' || scope === 'staging') {
          const cands = queryMinHashCandidates(stIndex, sigI.hashes, minHits);
          for (let ci = 0; ci < cands.length; ci++) {
            const j = cands[ci];
            const sigJ = stSigs[j];
            const lenJ = sigJ.norm.length;
            if (Math.min(lenI, lenJ) / Math.max(lenI, lenJ) < 0.45) continue;
            const sc = calcSortedHashJaccard(sigI.hashes, sigJ.hashes);
            if (sc >= threshold && sc > bestScore) {
              bestScore = sc;
              bestMatch = {
                score: Math.round(sc * 100),
                targetScope: 'staging',
                targetIndex: j,
                targetId: state.staging[j].id,
                targetSource: state.staging[j].source || '',
                targetLabel: `Hàng chờ #${j + 1} (${state.staging[j].id})`,
                targetTex: '',
                preview: (state.staging[j].tex || '').replace(/\s+/g, ' ').slice(0, 140),
              };
            }
          }
        }
        if (bestScore < 0.99 && (scope === 'both' || scope === 'bank')) {
          const cands = queryMinHashCandidates(bankIndex, sigI.hashes, minHits);
          for (let ci = 0; ci < cands.length; ci++) {
            const b = cands[ci];
            const sigB = bankSigs[b];
            const lenB = sigB.norm.length;
            if (Math.min(lenI, lenB) / Math.max(lenI, lenB) < 0.45) continue;
            const sc = calcSortedHashJaccard(sigI.hashes, sigB.hashes);
            if (sc >= threshold && sc > bestScore) {
              bestScore = sc;
              bestMatch = {
                score: Math.round(sc * 100),
                targetScope: 'bank',
                targetIndex: b,
                targetId: state.bank[b].id,
                targetSource: state.bank[b].source || '',
                targetLabel: `Ngân hàng #${b + 1} (${state.bank[b].id})`,
                targetTex: '',
                preview: (state.bank[b].tex || '').replace(/\s+/g, ' ').slice(0, 140),
              };
            }
          }
        }
      }

      if (scope === 'both' || scope === 'staging') {
        if (!stExact.has(sigI.norm)) stExact.set(sigI.norm, i);
        if (threshold < 0.98) indexAddMinHash(stIndex, sigI.hashes, i);
      }

      if (bestMatch) {
        state.staging[i].dupInfo = bestMatch;
        dupCount++;
      }

      if (performance.now() - lastYield > 24) {
        if (sumEl) {
          sumEl.textContent = `Đang quét trùng: ${i + 1}/${stCount} câu (${dupCount} trùng)...`;
        }
        await yieldToUi();
        lastYield = performance.now();
      }
    }

    const elapsedSec = ((performance.now() - tStart) / 1000).toFixed(2);
    if (sumEl) {
      if (dupScanCancelled) {
        sumEl.textContent = `Đã dừng quét — tạm thấy ${dupCount} câu trùng (${elapsedSec}s).`;
      } else {
        sumEl.textContent =
          dupCount > 0
            ? `Tìm thấy ${dupCount}/${stCount} câu trùng / gần giống (≥ ${Math.round(threshold * 100)}%) trong ${elapsedSec}s.`
            : `✓ Không phát hiện câu trùng lặp (ngưỡng ${Math.round(threshold * 100)}%, ${elapsedSec}s).`;
      }
    }
    saveState();
    renderStaging(true);
    showCompactStatus(
      dupScanCancelled
        ? `Đã dừng quét (${dupCount} trùng)`
        : dupCount > 0
          ? `⚠ Tìm thấy ${dupCount} câu trùng (${elapsedSec}s)`
          : `✓ Không có câu trùng (${elapsedSec}s)`
    );
  } finally {
    isDupScanning = false;
    if (stopBtn) stopBtn.classList.add('hidden');
    if (scanBtn) scanBtn.disabled = false;
  }
}

export function dismissDuplicateFlag(idx: number): void {
  if (!state.staging[idx]) return;
  delete state.staging[idx].dupInfo;
  saveState();
  renderStaging(false);
  showCompactStatus('✓ Đã giữ câu này (bỏ đánh dấu trùng)');
}

export function removeStagingDuplicates(): void {
  const dupCount = state.staging.filter((q) => q.dupInfo).length;
  if (!dupCount) return;
  if (!confirm(`Xóa ${dupCount} câu bị đánh dấu trùng / gần giống khỏi hàng chờ?`)) return;
  state.staging = state.staging.filter((q) => !q.dupInfo);
  saveState();
  updateBadges();
  renderStaging(true);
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
  for (const q of state.bank) state.staging.push(q);
  state.bank = [];
  saveState();
  updateBadges();
  onRenderBank?.();
  renderStaging(true);
}

export function applyAllStagingToBank(onRenderBank?: () => void): void {
  if (!state.staging.length) return;
  for (const item of state.staging) {
    const finalId = (item.aiSuggestedId || item.id).trim().toUpperCase();
    const patched = patchIdInTex(item.tex, item.id, finalId);
    const info = parseId6(patched);
    const nextItem: QuestionItem = {
      ...item,
      tex: patched,
      id: info.full,
      chapter: info.chapter,
      lesson: info.lesson,
      level: info.level,
    };
    delete nextItem.dupInfo;
    state.bank.push(nextItem);
  }
  state.staging = [];
  saveState();
  updateBadges();
  onRenderBank?.();
  renderStaging(true);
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

const STAGING_PAGE_SIZE = 50;
let stagingRenderLimit = STAGING_PAGE_SIZE;

export function showMoreStagingItems(): void {
  stagingRenderLimit += STAGING_PAGE_SIZE;
  renderStaging(false);
}

export function showAllStagingItems(): void {
  stagingRenderLimit = Number.MAX_SAFE_INTEGER;
  renderStaging(false);
}

function resolveDupTargetTex(dup: DuplicateMatch): string {
  if (dup.targetTex) return dup.targetTex;
  if (dup.targetScope === 'staging' && state.staging[dup.targetIndex]?.id === dup.targetId) {
    return state.staging[dup.targetIndex].tex || dup.preview || '';
  }
  if (dup.targetScope === 'bank' && state.bank[dup.targetIndex]?.id === dup.targetId) {
    return state.bank[dup.targetIndex].tex || dup.preview || '';
  }
  return dup.preview || '';
}

export function renderStaging(resetLimit = true): void {
  if (resetLimit) stagingRenderLimit = STAGING_PAGE_SIZE;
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

  const visibleRows = rows.slice(0, stagingRenderLimit);
  const remaining = rows.length - visibleRows.length;

  el.innerHTML =
    visibleRows
      .map(({ item, idx }) => {
        if (item.dupInfo) {
          const matchedTex = resolveDupTargetTex(item.dupInfo);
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
      .join('') +
    (remaining > 0
      ? `<div class="flex items-center justify-center gap-2 py-3">
          <button type="button" onclick="showMoreStagingItems()" class="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold">Xem thêm (+${Math.min(STAGING_PAGE_SIZE, remaining)} / còn ${remaining} câu)</button>
          <button type="button" onclick="showAllStagingItems()" class="px-3 py-1.5 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700 text-xs font-medium">Hiện tất cả (${rows.length})</button>
        </div>`
      : '');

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
