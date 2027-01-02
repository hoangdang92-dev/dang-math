import type { ProjectFile, QuestionItem } from '../types';
import { idbGet, idbSet, STORAGE_KEYS } from '../storage';
import { saveProjectState, saveState, state } from '../state';
import { escapeAttr, escapeHtml, escapeJsAttr } from '../utils';
import { getNormalizedTextCached, renderStaging } from './aiAudit';
import { parseTexQuestions } from './id6';
import { showBanner, showCompactStatus, switchTab, updateBadges } from './ui';

interface FsDirHandle {
  name: string;
  kind: 'directory';
  values: () => AsyncIterable<FsDirHandle | FsFileHandle>;
  queryPermission?: (opts: { mode: 'read' }) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (opts: { mode: 'read' }) => Promise<'granted' | 'denied' | 'prompt'>;
}

interface FsFileHandle {
  name: string;
  kind: 'file';
  getFile: () => Promise<File>;
}

type WinWithFs = Window & {
  showDirectoryPicker?: (opts?: { id?: string; mode?: 'read' }) => Promise<FsDirHandle>;
};

export interface ScannedTexFile {
  relPath: string;
  name: string;
  size: number;
  text: string;
  questions: QuestionItem[];
  newCount: number;
  selected: boolean;
}

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  '__macosx',
  '.vscode',
  '.idea',
  'ans',
  'build',
  'dist',
  'out',
]);

let savedDirHandle: FsDirHandle | null = null;
let savedFolderName = '';
let scannedFiles: ScannedTexFile[] = [];
let scanCancelled = false;
let isScanning = false;

let onAfterBankImportCb: (() => void) | null = null;
let onOpenInEditorCb: ((file: ProjectFile) => void) | null = null;

export function setFolderScannerHooks(hooks: {
  onBankUpdated: () => void;
  onOpenInEditor: (file: ProjectFile) => void;
}): void {
  onAfterBankImportCb = hooks.onBankUpdated;
  onOpenInEditorCb = hooks.onOpenInEditor;
}

function hasFsAccessApi(): boolean {
  return typeof (window as WinWithFs).showDirectoryPicker === 'function';
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function buildExistingNormSet(): Set<string> {
  const set = new Set<string>();
  for (const q of state.bank) {
    const n = getNormalizedTextCached(q);
    if (n) set.add(n);
  }
  for (const q of state.staging) {
    const n = getNormalizedTextCached(q);
    if (n) set.add(n);
  }
  return set;
}

function recountNewQuestions(): void {
  const existing = buildExistingNormSet();
  for (const f of scannedFiles) {
    let n = 0;
    for (const q of f.questions) {
      const norm = getNormalizedTextCached(q);
      if (!norm || !existing.has(norm)) n++;
    }
    f.newCount = n;
  }
}

export async function initFolderScanner(): Promise<void> {
  try {
    const name = localStorage.getItem(STORAGE_KEYS.bankFolderName) || '';
    if (name) savedFolderName = name;
    if (hasFsAccessApi()) {
      const handle = await idbGet<FsDirHandle>(STORAGE_KEYS.bankFolderHandle);
      if (handle && typeof handle.values === 'function') {
        savedDirHandle = handle;
        savedFolderName = handle.name || savedFolderName;
      }
    }
  } catch {
    // IndexedDB unavailable or handle invalid
  }
  updateSavedFolderChip();
}

function updateSavedFolderChip(): void {
  const chip = document.getElementById('saved-folder-chip');
  const nameEl = document.getElementById('saved-folder-name');
  if (!chip || !nameEl) return;
  if (savedDirHandle && savedFolderName) {
    nameEl.textContent = savedFolderName;
    chip.classList.remove('hidden');
  } else {
    chip.classList.add('hidden');
  }
}

async function ensureDirPermission(handle: FsDirHandle): Promise<boolean> {
  if (!handle.queryPermission || !handle.requestPermission) return true;
  try {
    const q = await handle.queryPermission({ mode: 'read' });
    if (q === 'granted') return true;
    const req = await handle.requestPermission({ mode: 'read' });
    return req === 'granted';
  } catch {
    return false;
  }
}

export function stopFolderScan(): void {
  scanCancelled = true;
}

export function closeFolderScanPanel(): void {
  scanCancelled = true;
  document.getElementById('folder-scan-panel')?.classList.add('hidden');
}

function setScanProgress(text: string, scanning: boolean): void {
  const prog = document.getElementById('folder-scan-progress');
  const stopBtn = document.getElementById('btn-stop-folder-scan');
  if (prog) prog.textContent = text;
  if (stopBtn) stopBtn.classList.toggle('hidden', !scanning);
}

async function walkDirHandle(
  dir: FsDirHandle,
  prefix: string,
  includeTxt: boolean,
  out: Array<{ relPath: string; file: File }>
): Promise<void> {
  if (scanCancelled) return;
  for await (const entry of dir.values()) {
    if (scanCancelled) return;
    if (entry.kind === 'directory') {
      if (IGNORED_DIRS.has(entry.name.toLowerCase())) continue;
      await walkDirHandle(entry, prefix ? `${prefix}/${entry.name}` : entry.name, includeTxt, out);
    } else if (entry.kind === 'file') {
      const lower = entry.name.toLowerCase();
      const match = lower.endsWith('.tex') || (includeTxt && lower.endsWith('.txt'));
      if (!match) continue;
      try {
        const file = await entry.getFile();
        out.push({ relPath: prefix ? `${prefix}/${entry.name}` : entry.name, file });
        if (out.length % 15 === 0) {
          setScanProgress(`Đang tìm file: ${out.length} file (${prefix || dir.name})...`, true);
        }
      } catch {
        // skip unreadable file
      }
    }
  }
}

async function processRawFileList(
  folderLabel: string,
  rawList: Array<{ relPath: string; file: File }>
): Promise<void> {
  const panel = document.getElementById('folder-scan-panel');
  const titleEl = document.getElementById('folder-scan-title');
  panel?.classList.remove('hidden');
  if (titleEl) titleEl.textContent = folderLabel;

  isScanning = true;
  scanCancelled = false;
  scannedFiles = [];
  const existingNorm = buildExistingNormSet();
  let totalQ = 0;
  let totalNew = 0;

  // Sort nicely by relative path
  rawList.sort((a, b) => a.relPath.localeCompare(b.relPath, 'vi'));

  try {
    for (let i = 0; i < rawList.length; i++) {
      if (scanCancelled) break;
      const item = rawList[i];
      if (i % 5 === 0 || i === rawList.length - 1) {
        setScanProgress(
          `Đang phân tích (${i + 1}/${rawList.length}): ${item.relPath} — ${totalQ} câu`,
          true
        );
        // Yield briefly to keep UI responsive on huge folders
        await new Promise((r) => window.setTimeout(r, 0));
      }
      try {
        const text = await item.file.text();
        const questions = parseTexQuestions(text, item.relPath);
        let newCount = 0;
        for (const q of questions) {
          const norm = getNormalizedTextCached(q);
          if (!norm || !existingNorm.has(norm)) newCount++;
        }
        totalQ += questions.length;
        totalNew += newCount;
        scannedFiles.push({
          relPath: item.relPath,
          name: item.file.name,
          size: item.file.size,
          text,
          questions,
          newCount,
          selected: newCount > 0,
        });
      } catch (err) {
        console.warn('[folderScanner] Failed reading:', item.relPath, err);
      }
    }
  } finally {
    isScanning = false;
  }

  // If no file had unimported questions yet (or all 0-question helper files), keep 0-question files unchecked
  if (scannedFiles.length > 0 && totalNew === 0 && totalQ > 0) {
    scannedFiles.forEach((f) => {
      f.selected = false;
    });
  }

  setScanProgress(
    scanCancelled
      ? `Đã dừng quét — đã đọc ${scannedFiles.length}/${rawList.length} file (${totalQ} câu, ${totalNew} câu mới).`
      : `✓ Quét xong ${scannedFiles.length} file .tex • Tổng ${totalQ} câu (${totalNew} câu mới).`,
    false
  );
  renderFolderScanList();
}

export async function pickAndScanFolder(): Promise<void> {
  if (isScanning) return;
  const includeTxt = !!(document.getElementById('chk-scan-txt') as HTMLInputElement | null)?.checked;

  if (!hasFsAccessApi()) {
    const inp = document.getElementById('folder-scan-fallback-input') as HTMLInputElement | null;
    if (inp) {
      inp.value = '';
      inp.click();
    }
    return;
  }

  try {
    const handle = await (window as WinWithFs).showDirectoryPicker!({
      id: 'dangmath-bank-folder',
      mode: 'read',
    });
    savedDirHandle = handle;
    savedFolderName = handle.name;
    localStorage.setItem(STORAGE_KEYS.bankFolderName, savedFolderName);
    try {
      await idbSet(STORAGE_KEYS.bankFolderHandle, handle);
    } catch {
      // ignore if handle can't be persisted
    }
    updateSavedFolderChip();

    const panel = document.getElementById('folder-scan-panel');
    panel?.classList.remove('hidden');
    const titleEl = document.getElementById('folder-scan-title');
    if (titleEl) titleEl.textContent = handle.name;

    scanCancelled = false;
    isScanning = true;
    setScanProgress(`Đang quét cấu trúc thư mục "${handle.name}"...`, true);
    const found: Array<{ relPath: string; file: File }> = [];
    await walkDirHandle(handle, '', includeTxt, found);
    if (!found.length) {
      isScanning = false;
      scannedFiles = [];
      setScanProgress(
        `Không tìm thấy file .tex${includeTxt ? '/.txt' : ''} nào trong thư mục "${handle.name}".`,
        false
      );
      renderFolderScanList();
      return;
    }
    await processRawFileList(handle.name, found);
  } catch (err) {
    isScanning = false;
    // User pressed Cancel in picker dialog -> ignore silently
    if (err instanceof DOMException && err.name === 'AbortError') return;
    console.warn('[folderScanner] showDirectoryPicker error:', err);
    showCompactStatus('Không mở được thư mục trực tiếp — chuyển sang chế độ chọn thư mục dự phòng');
    const inp = document.getElementById('folder-scan-fallback-input') as HTMLInputElement | null;
    if (inp) {
      inp.value = '';
      inp.click();
    }
  }
}

export async function rescanSavedFolder(): Promise<void> {
  if (!savedDirHandle) {
    await pickAndScanFolder();
    return;
  }
  const ok = await ensureDirPermission(savedDirHandle);
  if (!ok) {
    showCompactStatus('Chưa được cấp quyền đọc thư mục — hãy chọn lại thư mục', true);
    await pickAndScanFolder();
    return;
  }
  const includeTxt = !!(document.getElementById('chk-scan-txt') as HTMLInputElement | null)?.checked;
  document.getElementById('folder-scan-panel')?.classList.remove('hidden');
  scanCancelled = false;
  isScanning = true;
  setScanProgress(`Đang quét lại "${savedDirHandle.name}"...`, true);
  const found: Array<{ relPath: string; file: File }> = [];
  await walkDirHandle(savedDirHandle, '', includeTxt, found);
  await processRawFileList(savedDirHandle.name, found);
}

export async function forgetSavedFolder(): Promise<void> {
  savedDirHandle = null;
  savedFolderName = '';
  localStorage.removeItem(STORAGE_KEYS.bankFolderName);
  try {
    await idbSet(STORAGE_KEYS.bankFolderHandle, null);
  } catch {
    // ignore
  }
  updateSavedFolderChip();
  closeFolderScanPanel();
  showCompactStatus('Đã ngắt liên kết thư mục đã lưu');
}

export async function handleFallbackScanInput(fileList: FileList | null): Promise<void> {
  if (!fileList || !fileList.length) return;
  const includeTxt = !!(document.getElementById('chk-scan-txt') as HTMLInputElement | null)?.checked;
  const files = Array.from(fileList);
  const firstRel = files[0].webkitRelativePath || '';
  const folderLabel = firstRel.includes('/') ? firstRel.split('/')[0] : 'Thư mục đã chọn';

  const rawList: Array<{ relPath: string; file: File }> = [];
  for (const f of files) {
    const rel = f.webkitRelativePath || f.name;
    const parts = rel.split('/');
    if (parts.some((p) => IGNORED_DIRS.has(p.toLowerCase()))) continue;
    const lower = f.name.toLowerCase();
    if (lower.endsWith('.tex') || (includeTxt && lower.endsWith('.txt'))) {
      rawList.push({ relPath: rel, file: f });
    }
  }
  const inp = document.getElementById('folder-scan-fallback-input') as HTMLInputElement | null;
  if (inp) inp.value = '';
  if (!rawList.length) {
    document.getElementById('folder-scan-panel')?.classList.remove('hidden');
    scannedFiles = [];
    setScanProgress(`Không tìm thấy file .tex${includeTxt ? '/.txt' : ''} nào trong "${folderLabel}".`, false);
    renderFolderScanList();
    return;
  }
  await processRawFileList(folderLabel, rawList);
}

export function renderFolderScanList(): void {
  const listEl = document.getElementById('folder-scan-list');
  const importBtn = document.getElementById('btn-folder-scan-import') as HTMLButtonElement | null;
  if (!listEl) return;

  const query = ((document.getElementById('folder-scan-search') as HTMLInputElement | null)?.value || '')
    .trim()
    .toLowerCase();
  const skipDup = !!(document.getElementById('chk-scan-skip-dup') as HTMLInputElement | null)?.checked;

  const filtered = scannedFiles.filter((f) => {
    if (query && !f.relPath.toLowerCase().includes(query)) return false;
    return true;
  });

  if (!filtered.length) {
    listEl.innerHTML = `<div class="py-8 text-center text-xs text-slate-400">${scannedFiles.length ? 'Không có file nào khớp từ khóa lọc.' : 'Chưa có file .tex nào.'}</div>`;
  } else {
    listEl.innerHTML = filtered
      .map((f) => {
        const realIdx = scannedFiles.indexOf(f);
        const dirPart = f.relPath.includes('/') ? f.relPath.slice(0, f.relPath.lastIndexOf('/') + 1) : '';
        let badgeHtml = '';
        if (f.questions.length === 0) {
          badgeHtml = '<span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 text-[10px]">0 câu</span>';
        } else if (f.newCount === 0) {
          badgeHtml = `<span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 text-[10px]">${f.questions.length} câu • Đã có</span>`;
        } else if (f.newCount < f.questions.length) {
          badgeHtml = `<span class="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-semibold">${f.questions.length} câu • +${f.newCount} mới</span>`;
        } else {
          badgeHtml = `<span class="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-semibold">${f.questions.length} câu mới</span>`;
        }
        return `
          <div class="flex items-center gap-2 px-2.5 py-1.5 border-b border-slate-100 hover:bg-indigo-50/40 text-xs">
            <input type="checkbox" ${f.selected ? 'checked' : ''} onchange="toggleScannedFile(${realIdx}, this.checked)" class="rounded text-indigo-600 shrink-0" />
            <div class="min-w-0 flex-1">
              <div class="mono text-[11.5px] truncate" title="${escapeAttr(f.relPath)}">
                ${dirPart ? `<span class="text-slate-400">${escapeHtml(dirPart)}</span>` : ''}<span class="font-semibold text-slate-800">${escapeHtml(f.name)}</span>
              </div>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              ${badgeHtml}
              <span class="text-[10px] text-slate-400 w-14 text-right mono">${formatBytes(f.size)}</span>
              <button type="button" onclick="openScannedFileInEditor(${realIdx})" class="px-1.5 py-0.5 rounded bg-white hover:bg-indigo-100 text-indigo-700 border border-slate-200 text-[10px] font-medium" title="Mở file này trong Soạn thảo LaTeX">Mở</button>
            </div>
          </div>`;
      })
      .join('');
  }

  const chosen = scannedFiles.filter((f) => f.selected);
  const chosenQ = chosen.reduce((acc, f) => acc + (skipDup ? f.newCount : f.questions.length), 0);
  if (importBtn) {
    importBtn.disabled = chosen.length === 0 || chosenQ === 0;
    importBtn.textContent = `📥 Nạp ${chosen.length} file (${chosenQ} câu)`;
  }
}

export function toggleScannedFile(idx: number, checked: boolean): void {
  if (!scannedFiles[idx]) return;
  scannedFiles[idx].selected = checked;
  renderFolderScanList();
}

export function selectAllScannedFiles(mode: 'all' | 'none' | 'new'): void {
  const query = ((document.getElementById('folder-scan-search') as HTMLInputElement | null)?.value || '')
    .trim()
    .toLowerCase();
  for (const f of scannedFiles) {
    if (query && !f.relPath.toLowerCase().includes(query)) continue;
    if (mode === 'all') f.selected = f.questions.length > 0;
    else if (mode === 'none') f.selected = false;
    else f.selected = f.newCount > 0;
  }
  renderFolderScanList();
}

export async function importSelectedScannedFiles(): Promise<void> {
  const chosen = scannedFiles.filter((f) => f.selected && f.questions.length > 0);
  if (!chosen.length) {
    showCompactStatus('Hãy tích chọn ít nhất 1 file có câu hỏi', true);
    return;
  }
  const routeAi = !!(document.getElementById('chk-scan-route-ai') as HTMLInputElement | null)?.checked;
  const skipDup = !!(document.getElementById('chk-scan-skip-dup') as HTMLInputElement | null)?.checked;
  const existing = skipDup ? buildExistingNormSet() : null;

  let added = 0;
  let skippedDup = 0;
  let lastYield = performance.now();

  for (let i = 0; i < chosen.length; i++) {
    const f = chosen[i];
    for (const q of f.questions) {
      if (existing) {
        const norm = getNormalizedTextCached(q);
        if (norm && existing.has(norm)) {
          skippedDup++;
          continue;
        }
        if (norm) existing.add(norm);
      }
      if (routeAi) state.staging.push(q);
      else state.bank.push(q);
      added++;
    }
    if (performance.now() - lastYield > 28) {
      showCompactStatus(`📥 Đang nạp ${i + 1}/${chosen.length} file (+${added} câu)...`);
      await new Promise((r) => window.setTimeout(r, 0));
      lastYield = performance.now();
    }
  }

  if (added > 0 && !routeAi) state.activeGroup = '__ALL__';
  saveState(true);
  updateBadges();
  recountNewQuestions();
  if (skipDup) {
    for (const f of scannedFiles) {
      if (f.newCount === 0) f.selected = false;
    }
  }
  onAfterBankImportCb?.();
  renderStaging();
  renderFolderScanList();

  const targetLabel = routeAi ? 'Hàng chờ AI' : 'Ngân hàng';
  showBanner(
    added > 0 ? 'success' : 'error',
    `Đã nạp <b>${added} câu hỏi</b> từ <b>${chosen.length} file</b> vào <b>${targetLabel}</b>${skippedDup > 0 ? ` (tự bỏ qua <b>${skippedDup}</b> câu đã có)` : ''}.`
  );
  showCompactStatus(`✓ +${added} câu vào ${targetLabel}${skippedDup > 0 ? ` (bỏ ${skippedDup} trùng)` : ''}`);
}

export function openScannedFileInEditor(idx: number): void {
  const f = scannedFiles[idx];
  if (!f) return;
  const projFile: ProjectFile = {
    path: f.relPath,
    content: f.text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n'),
    isMain: /\\documentclass\b/.test(f.text),
    isBinary: false,
  };
  if (onOpenInEditorCb) {
    onOpenInEditorCb(projFile);
  } else {
    const existIdx = state.projectFiles.findIndex((x) => x.path === projFile.path);
    if (existIdx >= 0) state.projectFiles[existIdx] = projFile;
    else state.projectFiles.push(projFile);
    state.activeFilePath = projFile.path;
    if (!state.openTabs.includes(projFile.path)) state.openTabs.push(projFile.path);
    saveProjectState(true);
    switchTab('editor');
  }
  showCompactStatus(`✓ Đã mở ${f.name} trong Soạn thảo`);
}
