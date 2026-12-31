import type { QuestionItem } from '../types';
import { saveState, state } from '../state';
import { downloadTex, escapeAttr, escapeHtml, escapeJsAttr } from '../utils';
import { ensureId6CatalogLoaded, lookupId6Desc, parseTexQuestions } from './id6';
import { latexToLiveHtml, renderMath } from './latexPreview';
import { extractTexEntriesFromFiles, renderStaging } from './aiAudit';
import { showBanner, showCompactStatus, switchTab, updateBadges } from './ui';

let onInsertIntoEditor: ((tex: string) => void) | null = null;
export function setBankEditorBridge(fn: (tex: string) => void): void {
  onInsertIntoEditor = fn;
}

export async function handleFiles(fileList: FileList | null): Promise<void> {
  if (!fileList || !fileList.length) return;
  const routeAi = !!(document.getElementById('chk-route-ai') as HTMLInputElement | null)?.checked;
  showCompactStatus('📂 Đang đọc file...');
  const entries = await extractTexEntriesFromFiles(fileList);

  let totalFound = 0;
  const fileNames: string[] = [];
  let firstPreview = '';

  for (const ent of entries) {
    fileNames.push(ent.name);
    if (!firstPreview) firstPreview = ent.text.slice(0, 400);
    const parsed = parseTexQuestions(ent.text, ent.name);
    totalFound += parsed.length;
    if (routeAi) state.staging.push(...parsed);
    else state.bank.push(...parsed);
  }

  const fInp = document.getElementById('file-input') as HTMLInputElement | null;
  const dInp = document.getElementById('folder-input') as HTMLInputElement | null;
  if (fInp) fInp.value = '';
  if (dInp) dInp.value = '';

  saveState();
  updateBadges();
  renderBank();
  renderStaging();

  if (totalFound > 0) {
    showCompactStatus(`✓ +${totalFound} câu (${entries.length} file)`);
  } else {
    showBanner(
      'error',
      `Không tìm thấy khối <span class="mono">\\begin{ex|bt|vd|cau}</span> trong ${entries.length} file đã đọc (${escapeHtml(fileNames.slice(0, 5).join(', '))}). Trích đoạn 400 ký tự đầu:<pre class="mt-2 bg-white p-2 rounded border text-xs mono">${escapeHtml(firstPreview)}</pre>`
    );
  }
}

export function importFromPaste(): void {
  const inputEl = document.getElementById('paste-input') as HTMLTextAreaElement | null;
  const text = inputEl?.value || '';
  if (!text.trim()) return;
  const routeAi = !!(document.getElementById('chk-route-ai') as HTMLInputElement | null)?.checked;
  const parsed = parseTexQuestions(text, 'Dán trực tiếp');
  if (parsed.length === 0) {
    showBanner('error', 'Không tìm thấy khối câu hỏi hợp lệ (<span class="mono">\\begin{ex}...\\end{ex}</span>).');
    return;
  }
  if (routeAi) state.staging.push(...parsed);
  else state.bank.push(...parsed);
  if (inputEl) inputEl.value = '';
  saveState();
  updateBadges();
  renderBank();
  renderStaging();
  showBanner(
    'success',
    `Đã nạp và tự lưu <b>${parsed.length} câu hỏi</b> vào <b>${routeAi ? 'Hàng chờ AI' : 'Ngân hàng'}</b>.`
  );
}

/**
 * Fixed using String.raw so LaTeX backslashes (\begin, \choice, \True, \frac, \loigiai...)
 * are preserved verbatim instead of being eaten as JS escape sequences (\b, \t, \f).
 */
export function loadSampleData(): void {
  const sample = String.raw`%[2D1N1-1]
\begin{ex}
Cho hàm số $y = x^3 - 3x + 2$. Hàm số đồng biến trên khoảng nào dưới đây?
\choice{\True $(-\infty; -1)$}{$(-1; 1)$}{$(0; 2)$}{$(-1; +\infty)$}
\loigiai{$y' = 3x^2 - 3 > 0 \Leftrightarrow x < -1$ hoặc $x > 1$.}
\end{ex}

%[2D1H2-1]
\begin{ex}
Tìm giá trị cực tiểu của hàm số $y = x^4 - 2x^2 + 3$.
\choice{$3$}{\True $2$}{$1$}{$0$}
\loigiai{$y' = 4x^3 - 4x = 0 \Leftrightarrow x = 0, x = \pm 1$. Giá trị cực tiểu là $y(\pm 1) = 2$.}
\end{ex}

%[2D1N3-1]
\begin{ex}
Giá trị lớn nhất của hàm số $y = -x^2 + 4x$ trên đoạn $[0; 3]$ là:
\choice{$3$}{$0$}{\True $4$}{$2$}
\loigiai{Đỉnh parabol $x = 2 \in [0;3]$, $y(2) = 4$.}
\end{ex}

%[2D1H4-1]
\begin{ex}
Tiệm cận ngang của đồ thị hàm số $y = \frac{2x - 1}{x + 1}$ là đường thẳng:
\choice{$x = -1$}{\True $y = 2$}{$y = -1$}{$x = 2$}
\loigiai{$\lim_{x\to\pm\infty} y = 2$.}
\end{ex}

%[2D1H2-2]
\begin{ex}
Cho hàm số $y = x^3 - 3x^2 + 2$. Xét tính đúng sai của các mệnh đề sau:
\choiceTF{\True Hàm số có hai điểm cực trị}{Hàm số nghịch biến trên $(2; +\infty)$}{\True Đồ thị hàm số đi qua điểm $(0;2)$}{$y_{CT} = 2$}
\loigiai{Kiểm tra đạo hàm $y' = 3x^2 - 6x$.}
\end{ex}

%[2D1V1-3]
\begin{ex}
Có bao nhiêu giá trị nguyên của tham số $m \in [-5; 5]$ để hàm số $y = \frac{x+m}{x+1}$ đồng biến trên từng khoảng xác định?
\shortans{5}
\loigiai{$y' = \frac{1-m}{(x+1)^2} > 0 \Leftrightarrow m < 1$, suy ra $m \in \{-5,-4,-3,-2,-1,0\}$.}
\end{ex}`;

  const routeAi = !!(document.getElementById('chk-route-ai') as HTMLInputElement | null)?.checked;
  const parsed = parseTexQuestions(sample, 'Mau_Toan12.tex');
  if (routeAi) state.staging.push(...parsed);
  else state.bank.push(...parsed);
  saveState();
  updateBadges();
  renderBank();
  renderStaging();
  showBanner('success', `Đã nạp và tự lưu <b>${parsed.length} câu hỏi mẫu</b>.`);
}

export function clearBank(): void {
  if (!confirm('Bạn có chắc muốn xóa toàn bộ câu hỏi trong Ngân hàng không?')) return;
  state.bank = [];
  state.selectedIds.clear();
  state.activeGroup = '__ALL__';
  state.previewedBankUid = null;
  saveState();
  updateBadges();
  renderBank();
}

export function backupBankJson(): void {
  if (!state.bank.length && !state.staging.length) {
    alert('Chưa có dữ liệu để sao lưu!');
    return;
  }
  const payload = {
    version: 7,
    exportedAt: new Date().toISOString(),
    bank: state.bank,
    staging: state.staging,
    matrixRows: state.matrixRows,
  };
  downloadTex('sao_luu_ngan_hang_ID6.json', JSON.stringify(payload, null, 2));
}

export async function restoreBankJson(
  file: File | null,
  onRenderMatrix?: () => void
): Promise<void> {
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (Array.isArray(data.bank)) state.bank = data.bank;
    if (Array.isArray(data.staging)) state.staging = data.staging;
    if (Array.isArray(data.matrixRows)) state.matrixRows = data.matrixRows;
    saveState(true);
    updateBadges();
    renderBank();
    renderStaging();
    onRenderMatrix?.();
    showBanner('success', `Đã khôi phục thành công <b>${state.bank.length} câu hỏi</b> từ file sao lưu.`);
  } catch {
    alert('File sao lưu JSON không hợp lệ.');
  }
  const inp = document.getElementById('backup-json-input') as HTMLInputElement | null;
  if (inp) inp.value = '';
}

export function getFilteredBank(): QuestionItem[] {
  const q = ((document.getElementById('search-input') as HTMLInputElement | null)?.value || '')
    .trim()
    .toLowerCase();
  const lvl = (document.getElementById('filter-level') as HTMLSelectElement | null)?.value || '';
  const typ = (document.getElementById('filter-type') as HTMLSelectElement | null)?.value || '';
  const mode =
    ((document.getElementById('group-mode') as HTMLSelectElement | null)?.value as
      | 'id'
      | 'chapter'
      | 'lesson'
      | 'level'
      | 'type') || 'id';

  return state.bank.filter((item) => {
    if (state.activeGroup !== '__ALL__' && item[mode] !== state.activeGroup) return false;
    if (lvl && item.level !== lvl) return false;
    if (typ && item.type !== typ) return false;
    if (q && !(item.tex.toLowerCase().includes(q) || item.id.toLowerCase().includes(q))) return false;
    return true;
  });
}

export function setActiveGroup(group: string): void {
  state.activeGroup = group;
  renderBank();
}

export function renderBank(): void {
  // Warm up ID6 catalog lazily in background so tooltips appear smoothly
  void ensureId6CatalogLoaded();

  const mode =
    ((document.getElementById('group-mode') as HTMLSelectElement | null)?.value as
      | 'id'
      | 'chapter'
      | 'lesson'
      | 'level'
      | 'type') || 'id';
  const counts: Record<string, number> = {};
  state.bank.forEach((item) => {
    const key = item[mode] || 'Khác';
    counts[key] = (counts[key] || 0) + 1;
  });

  const groupEl = document.getElementById('group-list');
  if (groupEl) {
    let gHtml = `<button onclick="setActiveGroup('__ALL__')" class="w-full flex justify-between px-2 py-1.5 rounded-lg ${state.activeGroup === '__ALL__' ? 'bg-indigo-100 text-indigo-800 font-semibold' : 'hover:bg-slate-100'}"><span>Tất cả</span><span>${state.bank.length}</span></button>`;
    Object.keys(counts)
      .sort()
      .forEach((k) => {
        gHtml += `<button onclick="setActiveGroup('${escapeJsAttr(k)}')" class="w-full flex justify-between px-2 py-1.5 rounded-lg ${state.activeGroup === k ? 'bg-indigo-100 text-indigo-800 font-semibold' : 'hover:bg-slate-100'}"><span class="mono truncate">${escapeHtml(k)}</span><span>${counts[k]}</span></button>`;
      });
    groupEl.innerHTML = gHtml;
  }

  const list = getFilteredBank();
  const listEl = document.getElementById('question-list');
  if (!listEl) return;

  if (list.length === 0) {
    listEl.innerHTML =
      '<div class="bg-white rounded-xl border border-dashed p-8 text-center text-sm text-slate-400">Chưa có câu hỏi nào phù hợp bộ lọc.</div>';
    renderBankPreview();
    return;
  }

  if (!state.previewedBankUid || !state.bank.some((q) => q.uid === state.previewedBankUid)) {
    state.previewedBankUid = list[0].uid;
  }

  listEl.innerHTML = list
    .map((item, idx) => {
      const isPreview = item.uid === state.previewedBankUid;
      const shortSnippet = (item.tex || '').replace(/\s+/g, ' ').slice(0, 155);
      return `
      <div data-uid="${escapeAttr(item.uid)}" onclick="selectBankPreview('${escapeJsAttr(item.uid)}')" class="bank-q-card bg-white rounded-xl border border-slate-200 p-3 shadow-sm cursor-pointer transition hover:border-indigo-300 ${isPreview ? 'bank-card-active' : ''}">
        <div class="flex flex-wrap items-center justify-between gap-2 mb-1.5">
          <div class="flex items-center gap-1.5 text-xs">
            <input type="checkbox" ${state.selectedIds.has(item.uid) ? 'checked' : ''} onclick="event.stopPropagation()" onchange="toggleSelect('${escapeJsAttr(item.uid)}')" class="rounded text-indigo-600" />
            <span class="font-semibold text-slate-700">Câu ${idx + 1}</span>
            <span class="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 mono font-semibold" title="${escapeAttr(lookupId6Desc(item.id) || 'Chưa có mô tả trong danh mục')}">${escapeHtml(item.id)}</span>
            <span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">${escapeHtml(item.type)}</span>
            ${item.level ? `<span class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">Mức ${escapeHtml(item.level)}</span>` : ''}
          </div>
          <div class="flex items-center gap-2">
            <span class="text-[11px] text-slate-400 truncate max-w-[110px]" title="${escapeAttr(item.source)}">${escapeHtml(item.source)}</span>
            <button onclick="event.stopPropagation(); deleteBankItem('${escapeJsAttr(item.uid)}')" class="text-[11px] text-rose-500 hover:underline">Xóa</button>
          </div>
        </div>
        <div class="text-[11.5px] mono text-slate-600 bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-1.5 truncate">${escapeHtml(shortSnippet)}${item.tex.length > 155 ? '…' : ''}</div>
      </div>`;
    })
    .join('');

  renderBankPreview();
}

/**
 * Optimized card selection: toggles `.bank-card-active` in-place instead of rebuilding the whole DOM list.
 */
export function selectBankPreview(uid: string): void {
  state.previewedBankUid = uid;
  const listEl = document.getElementById('question-list');
  if (listEl) {
    listEl.querySelectorAll<HTMLElement>('.bank-q-card').forEach((card) => {
      card.classList.toggle('bank-card-active', card.dataset.uid === uid);
    });
  }
  renderBankPreview();
}

export function setBankPreviewMode(mode: 'render' | 'raw'): void {
  state.bankPreviewMode = mode;
  const bRender = document.getElementById('btn-bank-prev-render');
  const bRaw = document.getElementById('btn-bank-prev-raw');
  if (bRender && bRaw) {
    if (mode === 'render') {
      bRender.className = 'px-2 py-0.5 rounded font-semibold bg-indigo-600 text-white';
      bRaw.className = 'px-2 py-0.5 rounded font-semibold bg-slate-200 text-slate-700 hover:bg-slate-300';
    } else {
      bRaw.className = 'px-2 py-0.5 rounded font-semibold bg-indigo-600 text-white';
      bRender.className = 'px-2 py-0.5 rounded font-semibold bg-slate-200 text-slate-700 hover:bg-slate-300';
    }
  }
  renderBankPreview();
}

export function renderBankPreview(): void {
  const metaEl = document.getElementById('bank-preview-meta');
  const bodyEl = document.getElementById('bank-preview-body');
  const actEl = document.getElementById('bank-preview-actions');
  if (!bodyEl) return;

  const item = state.bank.find((q) => q.uid === state.previewedBankUid);
  if (!item) {
    metaEl?.classList.add('hidden');
    actEl?.classList.add('hidden');
    bodyEl.innerHTML =
      '<div class="py-12 text-center text-slate-400 text-xs space-y-1.5"><div class="text-2xl">📝</div><p class="font-medium text-slate-500">Bấm vào một câu hỏi bên trái để xem nhanh</p><p>Hỗ trợ hiển thị công thức toán KaTeX, đáp án và lời giải.</p></div>';
    return;
  }

  if (metaEl) {
    metaEl.classList.remove('hidden');
    const desc = lookupId6Desc(item.id);
    metaEl.innerHTML = `
      <div class="flex items-center gap-1.5 flex-wrap">
        <span class="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 mono font-bold">${escapeHtml(item.id)}</span>
        ${desc ? `<span class="text-[11px] text-indigo-700 font-medium">${escapeHtml(desc)}</span>` : ''}
        <span class="px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 font-medium">${escapeHtml(item.type)}</span>
        ${item.level ? `<span class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-medium">Mức ${escapeHtml(item.level)}</span>` : ''}
      </div>
      <span class="text-slate-400 truncate max-w-[140px]" title="${escapeAttr(item.source)}">${escapeHtml(item.source)}</span>
    `;
  }
  actEl?.classList.remove('hidden');

  if (state.bankPreviewMode === 'raw') {
    bodyEl.innerHTML = `<pre class="text-xs mono bg-slate-50 border border-slate-200 rounded-lg p-3 overflow-x-auto whitespace-pre-wrap">${escapeHtml(item.tex)}</pre>`;
  } else {
    bodyEl.innerHTML = `<div class="live-paper !p-4 !min-h-0 !shadow-none !border-slate-200">${latexToLiveHtml(item.tex, false)}</div>`;
    renderMath(bodyEl);
  }
}

export function copyPreviewedQuestion(): void {
  const item = state.bank.find((q) => q.uid === state.previewedBankUid);
  if (!item) return;
  void navigator.clipboard.writeText(item.tex).then(() => showCompactStatus('✓ Đã copy mã LaTeX'));
}

export function sendPreviewedToEditor(): void {
  const item = state.bank.find((q) => q.uid === state.previewedBankUid);
  if (!item) return;
  if (onInsertIntoEditor) {
    onInsertIntoEditor(item.tex);
  } else {
    switchTab('editor');
  }
  showCompactStatus('✓ Đã chèn câu hỏi vào Soạn thảo');
}

export function sendPreviewedToStaging(): void {
  const item = state.bank.find((q) => q.uid === state.previewedBankUid);
  if (!item) return;
  state.staging.push({
    ...item,
    uid: 'st_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
  });
  saveState();
  updateBadges();
  renderStaging();
  showCompactStatus('✓ Đã gửi sang Kiểm duyệt AI');
}

export function deleteBankItem(uid: string): void {
  state.bank = state.bank.filter((q) => q.uid !== uid);
  state.selectedIds.delete(uid);
  saveState();
  updateBadges();
  renderBank();
}

export function toggleSelect(uid: string): void {
  if (state.selectedIds.has(uid)) state.selectedIds.delete(uid);
  else state.selectedIds.add(uid);
  selectBankPreview(uid);
  updateBadges();
}

export function exportAllGrouped(): void {
  if (!state.bank.length) {
    alert('Ngân hàng đang trống!');
    return;
  }
  const groups: Record<string, string[]> = {};
  state.bank.forEach((item) => {
    if (!groups[item.id]) groups[item.id] = [];
    groups[item.id].push(item.tex);
  });
  let out = '';
  Object.keys(groups)
    .sort()
    .forEach((k) => {
      out += `% ============== MỤC: ${k} (${groups[k].length} câu) ==============\n\n`;
      out += groups[k].join('\n\n') + '\n\n';
    });
  downloadTex('ngan_hang_phan_loai_ID6.tex', out);
}

export function exportSelectedCart(): void {
  const chosen = state.bank.filter((q) => state.selectedIds.has(q.uid));
  if (!chosen.length) {
    alert('Bạn chưa tích chọn câu hỏi nào.');
    return;
  }
  downloadTex('cau_hoi_da_chon.tex', chosen.map((q) => q.tex).join('\n\n'));
}
