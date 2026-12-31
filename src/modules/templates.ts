import templatesRaw from '../data/templates.json';
import type { TemplateItem } from '../types';
import { saveProjectState, state } from '../state';
import { escapeHtml, escapeJsAttr } from '../utils';
import { showCompactStatus, switchTab } from './ui';

const TEMPLATE_LIBRARY = templatesRaw as TemplateItem[];

let activeTemplateCat: 'all' | 'exam' | 'book' | 'worksheet' = 'all';
let previewedTemplateId: string | null = null;

let onTemplateApplied: (() => void) | null = null;
export function setTemplateAppliedHook(cb: () => void): void {
  onTemplateApplied = cb;
}

export function filterTemplates(cat: 'all' | 'exam' | 'book' | 'worksheet'): void {
  activeTemplateCat = cat;
  (['all', 'exam', 'book', 'worksheet'] as const).forEach((c) => {
    const b = document.getElementById('tpl-cat-' + c);
    if (!b) return;
    b.className =
      c === cat
        ? 'tpl-cat-btn px-3 py-1.5 rounded-lg font-semibold bg-indigo-600 text-white'
        : 'tpl-cat-btn px-3 py-1.5 rounded-lg font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200';
  });
  renderTemplates();
}

export function renderTemplates(): void {
  const grid = document.getElementById('template-grid');
  if (!grid) return;
  const list =
    activeTemplateCat === 'all'
      ? TEMPLATE_LIBRARY
      : TEMPLATE_LIBRARY.filter((t) => t.cat === activeTemplateCat);

  grid.innerHTML = list
    .map(
      (tpl) => `
      <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-col justify-between space-y-3 hover:border-indigo-300 transition">
        <div class="space-y-1.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[11px] px-2 py-0.5 rounded-full font-semibold ${tpl.badgeColor}">${escapeHtml(tpl.catLabel)}</span>
            <span class="text-[11px] text-slate-400">${tpl.files.length} file</span>
          </div>
          <h3 class="font-bold text-sm text-slate-800">${escapeHtml(tpl.title)}</h3>
          <p class="text-xs text-slate-500 leading-relaxed">${escapeHtml(tpl.desc)}</p>
        </div>
        <div class="flex items-center gap-1.5 pt-2 border-t border-slate-100 text-xs">
          <button onclick="previewTemplate('${escapeJsAttr(tpl.id)}')" class="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium py-1.5 rounded-lg">👁 Xem mã</button>
          <button onclick="applyTemplateToEditor('${escapeJsAttr(tpl.id)}')" class="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold py-1.5 rounded-lg">🚀 Dùng mẫu này</button>
        </div>
      </div>`
    )
    .join('');
}

export function previewTemplate(id: string): void {
  const tpl = TEMPLATE_LIBRARY.find((t) => t.id === id);
  if (!tpl) return;
  previewedTemplateId = id;
  const box = document.getElementById('template-preview-box');
  const titleEl = document.getElementById('tpl-preview-title');
  const codeEl = document.getElementById('tpl-preview-code');
  if (titleEl) titleEl.textContent = `Xem trước: ${tpl.title}`;
  if (codeEl) {
    codeEl.textContent = tpl.files
      .map((f) => (tpl.files.length > 1 ? `% ===== FILE: ${f.path} =====\n` : '') + f.content)
      .join('\n\n');
  }
  if (box) {
    box.classList.remove('hidden');
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

export function copyActiveTemplate(): void {
  const tpl = TEMPLATE_LIBRARY.find((t) => t.id === previewedTemplateId);
  if (!tpl) return;
  const txt = tpl.files.map((f) => f.content).join('\n\n');
  void navigator.clipboard.writeText(txt).then(() => showCompactStatus('✓ Đã copy mã mẫu'));
}

export function useActiveTemplate(): void {
  if (previewedTemplateId) applyTemplateToEditor(previewedTemplateId);
}

export function applyTemplateToEditor(id: string): void {
  const tpl = TEMPLATE_LIBRARY.find((t) => t.id === id);
  if (!tpl) return;
  if (
    !confirm(
      `Áp dụng mẫu "${tpl.title}" vào trình Soạn thảo LaTeX?\n(Sẽ thay thế các file trùng tên trong dự án hiện tại)`
    )
  ) {
    return;
  }

  let mainPath = tpl.files[0].path;
  for (const f of tpl.files) {
    if (f.isMain) {
      state.projectFiles.forEach((pf) => {
        pf.isMain = false;
      });
      mainPath = f.path;
    }
    const idx = state.projectFiles.findIndex((pf) => pf.path === f.path);
    const entry = { path: f.path, content: f.content, isMain: !!f.isMain, isBinary: false };
    if (idx >= 0) state.projectFiles[idx] = entry;
    else state.projectFiles.push(entry);
  }
  state.openTabs = [mainPath];
  state.activeFilePath = mainPath;
  saveProjectState(true);
  onTemplateApplied?.();
  switchTab('editor');
  showCompactStatus(`✓ Đã mở mẫu: ${tpl.title}`);
}
