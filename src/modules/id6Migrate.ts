import type { QuestionItem } from '../types';
import { saveState, state } from '../state';
import { downloadTex, escapeAttr, escapeHtml, fileToBase64 } from '../utils';
import { callGeminiWithFallback, getPreferredModel, getSavedApiKey } from './aiAudit';
import { ensureId6CatalogLoaded, lookupId6Desc, parseId6, patchIdInTex } from './id6';
import { showCompactStatus, updateBadges } from './ui';

const MAP_STORAGE_KEY = 'dangmath_id6_legacy_map_v1';

export interface LegacyMapEntry {
  oldId: string;
  newId: string;
  reason?: string;
  checked: boolean;
}

let legacyMapRows: LegacyMapEntry[] = [];
let loadedLegacyTex = '';
let loadedLegacyFilename = 'ngan_hang_id6_moi.tex';
let onBankChangedCb: (() => void) | null = null;

export function setId6MigrateHook(cb: () => void): void {
  onBankChangedCb = cb;
}

export function loadSavedLegacyMap(): void {
  try {
    const raw = localStorage.getItem(MAP_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as LegacyMapEntry[];
      if (Array.isArray(parsed)) legacyMapRows = parsed;
    }
  } catch {
    // ignore corrupt localStorage
  }
}

function persistLegacyMap(): void {
  try {
    localStorage.setItem(MAP_STORAGE_KEY, JSON.stringify(legacyMapRows));
  } catch {
    // ignore quota error
  }
}

/**
 * Normalize legacy cognitive level letters from the old 2006 curriculum (Y/B/K/G)
 * to the new GDPT 2018 letters (N/H/V/C) when building suggestions.
 */
function normalizeLegacyLevelChar(ch: string): string {
  const u = ch.toUpperCase();
  if (u === 'Y') return 'N';
  if (u === 'B') return 'H';
  if (u === 'K') return 'V';
  if (u === 'G') return 'C';
  return u;
}

function normalizeIdToken(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/^%?\s*\[?/, '')
    .replace(/\]?$/, '')
    .replace(/\s+/g, '')
    .toUpperCase();
}

export function parseLegacyMapText(): void {
  const ta = document.getElementById('migrate-map-input') as HTMLTextAreaElement | null;
  if (!ta?.value.trim()) {
    alert('Hãy dán bảng ánh xạ dạng `2D1Y1-1 -> 2D1N1-1` (mỗi dòng 1 cặp) hoặc nạp file .csv/.txt/.json!');
    return;
  }
  const lines = ta.value.split(/\r?\n/);
  const mapByOld = new Map<string, LegacyMapEntry>();
  legacyMapRows.forEach((r) => mapByOld.set(r.oldId, r));

  let added = 0;
  for (const line of lines) {
    const clean = line.trim();
    if (!clean || clean.startsWith('#')) continue;
    const parts = clean.split(/\s*(?:->|=>|→|=|\t|,|;)\s*/);
    if (parts.length < 2) continue;
    const oldId = normalizeIdToken(parts[0]);
    const newId = normalizeIdToken(parts[1]);
    if (!oldId || !newId) continue;
    mapByOld.set(oldId, {
      oldId,
      newId,
      reason: parts[2] ? parts.slice(2).join(' ') : 'Từ bảng ánh xạ',
      checked: true,
    });
    added++;
  }
  legacyMapRows = Array.from(mapByOld.values());
  persistLegacyMap();
  void renderLegacyMapTable();
  showCompactStatus(`✓ Đã nạp ${added} cặp ánh xạ ID cũ → mới (tổng ${legacyMapRows.length} cặp)`);
}

export async function handleLegacyMapFile(file: File | null): Promise<void> {
  if (!file) return;
  const name = file.name.toLowerCase();
  if (name.endsWith('.json')) {
    try {
      const data = JSON.parse(await file.text()) as LegacyMapEntry[] | Record<string, string>;
      if (Array.isArray(data)) {
        legacyMapRows = data.map((r) => ({
          oldId: normalizeIdToken(r.oldId),
          newId: normalizeIdToken(r.newId),
          reason: r.reason || '',
          checked: r.checked !== false,
        }));
      } else if (data && typeof data === 'object') {
        legacyMapRows = Object.entries(data).map(([k, v]) => ({
          oldId: normalizeIdToken(k),
          newId: normalizeIdToken(String(v)),
          reason: 'Từ file JSON',
          checked: true,
        }));
      }
      persistLegacyMap();
      await renderLegacyMapTable();
      showCompactStatus(`✓ Đã nhập ${legacyMapRows.length} cặp từ ${file.name}`);
    } catch (err) {
      showCompactStatus('File JSON không hợp lệ: ' + (err instanceof Error ? err.message : String(err)), true);
    }
    return;
  }

  if (name.endsWith('.csv') || name.endsWith('.txt') || name.endsWith('.tsv')) {
    const text = await file.text();
    const ta = document.getElementById('migrate-map-input') as HTMLTextAreaElement | null;
    if (ta) ta.value = text;
    parseLegacyMapText();
    return;
  }

  // PDF or image of old ID table -> ask Gemini AI to extract & map to new ID6 catalog
  await aiBuildLegacyMapFromFile(file);
}

export async function aiBuildLegacyMapFromFile(file: File | null): Promise<void> {
  if (!file) return;
  const apiKey = getSavedApiKey();
  if (!apiKey) {
    alert('Vui lòng nhập Gemini API Key trong "⚙ Cài đặt" để AI đọc bảng ID cũ (PDF/Ảnh).');
    return;
  }
  const statusEl = document.getElementById('migrate-status');
  if (statusEl) {
    statusEl.className = 'text-xs text-indigo-700 font-medium';
    statusEl.textContent = `Đang đọc bảng ID cũ từ "${file.name}" và đối chiếu với danh mục ID6 mới...`;
  }

  try {
    await ensureId6CatalogLoaded();
    const catMod = (await import('../data/id6_catalog.json')).default as Record<string, string>;
    const gradeHint = (document.getElementById('migrate-grade-hint') as HTMLSelectElement | null)?.value || 'auto';
    const entries = Object.entries(catMod);
    const filtered =
      gradeHint !== 'auto' ? entries.filter(([k]) => k[0] === gradeHint) : entries.filter(([k]) => /[012]/.test(k[0]));
    const catalogStr = filtered
      .slice(0, 260)
      .map(([k, v]) => `${k}: ${v}`)
      .join('\n');

    const base64 = await fileToBase64(file);
    const prompt = `Bạn là chuyên gia chương trình Toán GDPT 2018. File đính kèm là BẢNG MÃ ID6 CŨ (chương trình 2006).
Hãy đọc các mã ID cũ kèm nội dung bài/dạng và ánh xạ từng mã sang MÃ ID6 MỚI tương ứng nhất trong danh mục dưới đây.
Lưu ý: mức độ cũ Y/B/K/G (hoặc NB/TH/VD/VDC) tương ứng N/H/V/C ở ký tự thứ 4 (dùng ? nếu muốn giữ quy tắc mẫu).
Danh mục ID6 mới:
${catalogStr}

Trả về DUY NHẤT JSON:
{
  "mappings": [
    { "oldId": "2D1?1-1", "newId": "2D1?1-1", "reason": "Cùng nội dung tính đơn điệu" }
  ]
}`;

    const { parsed, usedModel } = await callGeminiWithFallback(apiKey, getPreferredModel(), [
      { text: prompt },
      { inlineData: { mimeType: file.type || 'application/pdf', data: base64 } },
    ]);

    const arr = Array.isArray(parsed.mappings) ? parsed.mappings : [];
    const mapByOld = new Map<string, LegacyMapEntry>();
    legacyMapRows.forEach((r) => mapByOld.set(r.oldId, r));
    for (const row of arr as Array<Record<string, unknown>>) {
      const oldId = normalizeIdToken(String(row.oldId || ''));
      const newId = normalizeIdToken(String(row.newId || ''));
      if (!oldId || !newId) continue;
      mapByOld.set(oldId, {
        oldId,
        newId,
        reason: String(row.reason || 'AI đề xuất').trim(),
        checked: true,
      });
    }
    legacyMapRows = Array.from(mapByOld.values());
    persistLegacyMap();
    await renderLegacyMapTable();
    if (statusEl) {
      statusEl.className = 'text-xs text-emerald-700 font-medium';
      statusEl.textContent = `✓ AI đã lập ${arr.length} cặp ánh xạ (${usedModel}). Hãy kiểm tra lại trước khi áp dụng!`;
    }
  } catch (err) {
    if (statusEl) {
      statusEl.className = 'text-xs text-rose-600 font-medium';
      statusEl.textContent = 'Lỗi AI lập bảng: ' + (err instanceof Error ? err.message : String(err));
    }
  }
}

export async function handleLegacyTexUpload(file: File | null): Promise<void> {
  if (!file) return;
  loadedLegacyTex = await file.text();
  loadedLegacyFilename = file.name.replace(/\.tex$/i, '') + '_id6_moi.tex';
  const info = document.getElementById('migrate-tex-info');
  const foundIds = new Set<string>();
  const re = /\[([0126789][CDHKVTL][0-9A-Z][NHVCYBKG]\d{1,2}\s*-\s*\d{1,2})\]/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(loadedLegacyTex)) !== null) {
    foundIds.add(m[1].replace(/\s+/g, '').toUpperCase());
  }
  if (info) {
    info.innerHTML = `Đã nạp <b>${escapeHtml(file.name)}</b> — phát hiện <b>${foundIds.size}</b> mã ID6 duy nhất trong file.`;
  }
  showCompactStatus(`✓ Đã nạp ${file.name} (${foundIds.size} mã ID)`);
}

export function extractLegacyIdsFromBank(): void {
  const unique = new Set<string>();
  for (const q of state.bank) {
    if (q.id && q.id !== 'CHUA_GAN_ID') unique.add(q.id.toUpperCase());
  }
  const mapByOld = new Map<string, LegacyMapEntry>();
  legacyMapRows.forEach((r) => mapByOld.set(r.oldId, r));
  let added = 0;
  for (const id of unique) {
    const pat = id.length >= 5 ? id.slice(0, 3) + '?' + id.slice(4) : id;
    if (!mapByOld.has(id) && !mapByOld.has(pat)) {
      const m = id.match(/^([0126789][CDHKVTL][0-9A-Z])([NHVCYBKG])([0-9A-Z]-\d{1,2})$/);
      const autoNew = m ? `${m[1]}${normalizeLegacyLevelChar(m[2])}${m[3]}` : id;
      mapByOld.set(id, { oldId: id, newId: autoNew, reason: 'Từ Ngân hàng hiện tại', checked: true });
      added++;
    }
  }
  legacyMapRows = Array.from(mapByOld.values());
  persistLegacyMap();
  void renderLegacyMapTable();
  showCompactStatus(`✓ Đã lấy ${added} mã mới từ Ngân hàng (${unique.size} mã duy nhất)`);
}

export function updateLegacyMapRow(idx: number, field: 'newId' | 'checked', value: string | boolean): void {
  const row = legacyMapRows[idx];
  if (!row) return;
  if (field === 'checked') row.checked = Boolean(value);
  else row.newId = normalizeIdToken(String(value));
  persistLegacyMap();
  void renderLegacyMapTable();
}

export function removeLegacyMapRow(idx: number): void {
  legacyMapRows.splice(idx, 1);
  persistLegacyMap();
  void renderLegacyMapTable();
}

export function exportLegacyMapJson(): void {
  if (!legacyMapRows.length) {
    alert('Bảng ánh xạ đang trống.');
    return;
  }
  downloadTex('bang_anh_xa_id6_cu_moi.json', JSON.stringify(legacyMapRows, null, 2));
  showCompactStatus('✓ Đã xuất bảng ánh xạ (.json)');
}

export function clearLegacyMap(): void {
  if (!confirm('Xóa toàn bộ bảng ánh xạ ID6 cũ → mới?')) return;
  legacyMapRows = [];
  persistLegacyMap();
  void renderLegacyMapTable();
}

export async function renderLegacyMapTable(): Promise<void> {
  const tbody = document.getElementById('migrate-map-tbody');
  const countEl = document.getElementById('migrate-map-count');
  if (countEl) countEl.textContent = `${legacyMapRows.length} cặp`;
  if (!tbody) return;
  await ensureId6CatalogLoaded();
  if (!legacyMapRows.length) {
    tbody.innerHTML =
      '<tr><td colspan="5" class="py-8 text-center text-xs text-slate-400">Chưa có cặp ánh xạ nào. Hãy dán bảng ID cũ → mới, tải file .csv/.json/.pdf hoặc bấm "Lấy mã từ Ngân hàng".</td></tr>';
    return;
  }
  tbody.innerHTML = legacyMapRows
    .map((r, i) => {
      const desc = lookupId6Desc(r.newId.replace(/\?/g, 'N'));
      return `<tr class="border-b border-slate-100 hover:bg-slate-50">
        <td class="p-2 text-center"><input type="checkbox" ${r.checked ? 'checked' : ''} onchange="updateLegacyMapRow(${i}, 'checked', this.checked)" class="rounded text-indigo-600" /></td>
        <td class="p-2 mono font-semibold text-rose-700">${escapeHtml(r.oldId)}</td>
        <td class="p-2"><input type="text" value="${escapeAttr(r.newId)}" onchange="updateLegacyMapRow(${i}, 'newId', this.value)" class="w-32 border border-slate-300 rounded px-1.5 py-0.5 mono font-semibold text-emerald-700 text-xs" /></td>
        <td class="p-2 text-[11px] text-slate-600">${desc ? escapeHtml(desc) : `<span class="text-slate-400">${escapeHtml(r.reason || 'Chưa khớp mô tả danh mục mới')}</span>`}</td>
        <td class="p-2 text-center"><button type="button" onclick="removeLegacyMapRow(${i})" class="text-rose-500 hover:text-rose-700 font-bold text-xs">✕</button></td>
      </tr>`;
    })
    .join('');
}

function resolveMappedId(oldIdRaw: string): string | null {
  const oldId = normalizeIdToken(oldIdRaw);
  const active = legacyMapRows.filter((r) => r.checked && r.oldId && r.newId);
  // Exact match first
  const exact = active.find((r) => r.oldId === oldId);
  if (exact) {
    if (exact.newId.includes('?') && oldId.length >= 4) {
      return exact.newId.replace('?', normalizeLegacyLevelChar(oldId[3]));
    }
    return exact.newId;
  }
  // Wildcard ? match (e.g. 2D1?1-1 matches 2D1Y1-1 / 2D1B1-1)
  if (oldId.length >= 5) {
    const oldPat = oldId.slice(0, 3) + '?' + oldId.slice(4);
    const patMatch = active.find((r) => r.oldId === oldPat);
    if (patMatch) {
      return patMatch.newId.includes('?')
        ? patMatch.newId.replace('?', normalizeLegacyLevelChar(oldId[3]))
        : patMatch.newId;
    }
  }
  return null;
}

export function applyLegacyMapToBank(): void {
  if (!state.bank.length) {
    alert('Ngân hàng đang trống.');
    return;
  }
  let changed = 0;
  state.bank.forEach((q: QuestionItem) => {
    const nextId = resolveMappedId(q.id);
    if (nextId && nextId !== q.id) {
      q.tex = patchIdInTex(q.tex, q.id, nextId);
      const info = parseId6(q.tex);
      q.id = nextId;
      q.chapter = info.chapter !== 'Chưa gắn ID' ? info.chapter : nextId.slice(0, 3);
      q.lesson = info.lesson !== 'Chưa gắn ID' ? info.lesson : nextId.slice(0, 3) + '?' + (nextId[4] || '');
      q.level = info.level || nextId[3] || q.level;
      changed++;
    }
  });
  saveState(true);
  updateBadges();
  onBankChangedCb?.();
  showCompactStatus(`✓ Đã chuyển đổi mã ID6 cho ${changed}/${state.bank.length} câu trong Ngân hàng!`);
}

export function applyLegacyMapAndDownloadTex(): void {
  if (!loadedLegacyTex) {
    alert('Hãy tải file .tex cũ ở bước 2 trước.');
    return;
  }
  let count = 0;
  const rewritten = loadedLegacyTex.replace(
    /\[([0126789][CDHKVTL][0-9A-Z][NHVCYBKG][0-9A-Z]\s*-\s*\d{1,2})\]/gi,
    (full, idStr: string) => {
      const nextId = resolveMappedId(idStr);
      if (nextId) {
        count++;
        return `[${nextId}]`;
      }
      return full;
    }
  );
  downloadTex(loadedLegacyFilename, rewritten);
  showCompactStatus(`✓ Đã đổi ${count} mã ID và tải file ${loadedLegacyFilename}`);
}
