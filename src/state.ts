import type { GeneratedExam, MatrixRow, ProjectFile, QuestionItem } from './types';
import { idbSet, loadPersisted, STORAGE_KEYS } from './storage';

export const DEFAULT_EDITOR_TEMPLATE = String.raw`\documentclass[12pt,a4paper]{article}
\usepackage[utf8]{vietnam}
\usepackage[top=1.5cm,bottom=1.5cm,left=1.5cm,right=1.5cm]{geometry}
\usepackage{amsmath,amssymb,amsfonts}
\usepackage[solcolor]{ex_test}
\begin{document}

\begin{center}
{\Large\bfseries ĐỀ KIỂM TRA MẪU}
\end{center}

% Gõ \ để xem gợi ý lệnh nhanh!
%[2D1N1-1]
\begin{ex}
Cho hàm số $y = x^3 - 3x + 2$. Hàm số đồng biến trên khoảng nào dưới đây?
\choice
{\True $(-\infty; -1)$}
{$(-1; 1)$}
{$(0; 2)$}
{$(-1; +\infty)$}
\loigiai{
Ta có $y' = 3x^2 - 3 > 0 \Leftrightarrow x < -1$ hoặc $x > 1$.
}
\end{ex}

\end{document}`;

export const DEFAULT_MATRIX_ROWS: MatrixRow[] = [
  { label: 'Bài 1: Tính đơn điệu của hàm số', prefix: '2D1?1', type: 'ABCD', level: 'N', count: 1 },
  { label: 'Bài 2: Cực trị của hàm số', prefix: '2D1?2', type: 'ABCD', level: 'H', count: 1 },
  { label: 'Bài 3: GTLN - GTNN của hàm số', prefix: '2D1?3', type: 'ABCD', level: 'N', count: 1 },
  { label: 'Bài 4: Đường tiệm cận', prefix: '2D1?4', type: 'ABCD', level: 'H', count: 1 },
  { label: 'Bài 2: Cực trị (Đúng/Sai)', prefix: '2D1?2', type: 'TF', level: 'H', count: 1 },
  { label: 'Bài 1: Đơn điệu có tham số m (TLN)', prefix: '2D1?1-3', type: 'TLN', level: 'V', count: 1 },
];

export interface PersistedProjectState {
  files: ProjectFile[];
  active: string;
  openTabs: string[];
}

export const state = {
  bank: [] as QuestionItem[],
  staging: [] as QuestionItem[],
  selectedIds: new Set<string>(),
  activeGroup: '__ALL__',
  previewedBankUid: null as string | null,
  bankPreviewMode: 'render' as 'render' | 'raw',
  matrixRows: [...DEFAULT_MATRIX_ROWS] as MatrixRow[],
  generatedExams: [] as GeneratedExam[],
  projectFiles: [
    { path: 'main.tex', content: DEFAULT_EDITOR_TEMPLATE, isMain: true, isBinary: false },
  ] as ProjectFile[],
  activeFilePath: 'main.tex',
  openTabs: ['main.tex'] as string[],
};

let onStateSavedHook: (() => void) | null = null;
export function registerOnStateSaved(cb: () => void): void {
  onStateSavedHook = cb;
}

let bankSaveTimer: number | null = null;
let projectSaveTimer: number | null = null;

function updateStorageStatus(ok: boolean, msg?: string): void {
  const statusEl = document.getElementById('storage-status');
  if (!statusEl) return;
  if (ok) {
    const time = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    statusEl.textContent = msg || `Đã tự lưu (${state.bank.length} câu) lúc ${time}`;
    statusEl.className = 'text-[10px] text-emerald-600 text-center';
  } else {
    statusEl.textContent = msg || 'Lỗi lưu dữ liệu — hãy bấm Sao lưu (.json)!';
    statusEl.className = 'text-[10px] text-rose-600 text-center font-medium';
  }
}

export function saveState(immediate = false): void {
  const persist = async () => {
    try {
      await Promise.all([
        idbSet(STORAGE_KEYS.bank, state.bank),
        idbSet(STORAGE_KEYS.staging, state.staging),
        idbSet(STORAGE_KEYS.matrix, state.matrixRows),
      ]);
      updateStorageStatus(true);
      onStateSavedHook?.();
    } catch (e) {
      console.error('[state] saveState failed:', e);
      updateStorageStatus(false);
    }
  };
  if (immediate) {
    if (bankSaveTimer) {
      window.clearTimeout(bankSaveTimer);
      bankSaveTimer = null;
    }
    void persist();
    return;
  }
  if (bankSaveTimer) window.clearTimeout(bankSaveTimer);
  bankSaveTimer = window.setTimeout(() => void persist(), 250);
}

export function saveProjectState(immediate = false): void {
  const persist = async () => {
    try {
      const payload: PersistedProjectState = {
        files: state.projectFiles,
        active: state.activeFilePath,
        openTabs: state.openTabs,
      };
      await idbSet(STORAGE_KEYS.project, payload);
      onStateSavedHook?.();
    } catch (e) {
      console.warn('[state] Không thể lưu project files:', e);
    }
  };
  if (immediate) {
    if (projectSaveTimer) {
      window.clearTimeout(projectSaveTimer);
      projectSaveTimer = null;
    }
    void persist();
    return;
  }
  if (projectSaveTimer) window.clearTimeout(projectSaveTimer);
  projectSaveTimer = window.setTimeout(() => void persist(), 500);
}

export async function loadAllState(): Promise<void> {
  const [b, s, m, p] = await Promise.all([
    loadPersisted<QuestionItem[]>(STORAGE_KEYS.bank),
    loadPersisted<QuestionItem[]>(STORAGE_KEYS.staging),
    loadPersisted<MatrixRow[]>(STORAGE_KEYS.matrix),
    loadPersisted<PersistedProjectState>(STORAGE_KEYS.project),
  ]);

  if (Array.isArray(b)) state.bank = b;
  if (Array.isArray(s)) state.staging = s;
  if (Array.isArray(m) && m.length) state.matrixRows = m;

  if (p && Array.isArray(p.files) && p.files.length) {
    state.projectFiles = p.files;
    state.activeFilePath = typeof p.active === 'string' ? p.active : p.files[0].path;
    if (Array.isArray(p.openTabs)) {
      state.openTabs = p.openTabs.filter((path) =>
        state.projectFiles.some((f) => f.path === path && !f.isBinary)
      );
    } else {
      state.openTabs = state.activeFilePath ? [state.activeFilePath] : [];
    }
    if (
      state.activeFilePath &&
      !state.openTabs.includes(state.activeFilePath) &&
      state.projectFiles.some((f) => f.path === state.activeFilePath && !f.isBinary)
    ) {
      state.openTabs.push(state.activeFilePath);
    }
  }
}

export function getActiveFile(): ProjectFile | null {
  if (!state.activeFilePath) return null;
  return state.projectFiles.find((f) => f.path === state.activeFilePath) || null;
}
