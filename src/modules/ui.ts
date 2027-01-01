import type { AppTab, BankSubTab } from '../types';
import { state } from '../state';
import { STORAGE_KEYS } from '../storage';

let compactTimer: number | null = null;
export let activeBankSubTab: BankSubTab = 'bank';

export interface UiHooks {
  onRenderBank?: () => void;
  onRenderStaging?: () => void;
  onRenderMigrate?: () => void;
  onRenderMatrix?: () => void;
  onRenderTemplates?: () => void;
  onEnterEditor?: () => void;
}

let hooks: UiHooks = {};
export function setUiHooks(h: UiHooks): void {
  hooks = h;
}

export function updateBadges(): void {
  const b1 = document.getElementById('badge-bank');
  const b2 = document.getElementById('badge-staging');
  const sb1 = document.getElementById('subbadge-bank');
  const sb2 = document.getElementById('subbadge-staging');
  const cc = document.getElementById('cart-count');
  if (b1) b1.textContent = String(state.bank.length);
  if (b2) b2.textContent = String(state.staging.length);
  if (sb1) sb1.textContent = String(state.bank.length);
  if (sb2) sb2.textContent = String(state.staging.length);
  if (cc) cc.textContent = String(state.selectedIds.size);
}

export function switchBankSubTab(sub: BankSubTab): void {
  activeBankSubTab = sub;
  (['bank', 'ai', 'migrate'] as const).forEach((s) => {
    const panel = document.getElementById('subtab-' + s);
    const btn = document.getElementById('subtab-btn-' + s);
    if (panel) panel.classList.toggle('hidden', s !== sub);
    if (btn) btn.classList.toggle('active', s === sub);
  });
  if (sub === 'ai') hooks.onRenderStaging?.();
  if (sub === 'bank') hooks.onRenderBank?.();
  if (sub === 'migrate') hooks.onRenderMigrate?.();
}

export function switchTab(tab: AppTab): void {
  let targetTab: Exclude<AppTab, 'ai'> = tab === 'ai' ? 'bank' : tab;
  if (tab === 'ai') activeBankSubTab = 'ai';

  (['editor', 'bank', 'matrix', 'templates'] as const).forEach((t) => {
    const sec = document.getElementById('tab-' + t);
    if (sec) sec.classList.toggle('hidden', t !== targetTab);
    const btn = document.getElementById('tab-btn-' + t);
    if (btn) btn.classList.toggle('active', t === targetTab);
  });

  if (targetTab === 'matrix') hooks.onRenderMatrix?.();
  if (targetTab === 'templates') hooks.onRenderTemplates?.();
  if (targetTab === 'bank') switchBankSubTab(activeBankSubTab);

  const mainEl = document.getElementById('app-main');
  if (mainEl) mainEl.classList.toggle('editor-wide-mode', targetTab === 'editor');
  if (targetTab === 'editor') hooks.onEnterEditor?.();
}

export function toggleEditorPane(which: 'files' | 'pdf'): void {
  const pane = document.getElementById(which === 'files' ? 'pane-files' : 'pane-pdf');
  const resizer = document.getElementById(which === 'files' ? 'resizer-1' : 'resizer-2');
  pane?.classList.toggle('hidden');
  resizer?.classList.toggle('hidden');
}

export function showCompactStatus(text: string, isError = false): void {
  const pill = document.getElementById('compact-status');
  if (!pill) return;
  pill.textContent = text;
  pill.className =
    'fixed bottom-4 right-4 z-50 text-xs px-3.5 py-2 rounded-xl font-semibold shadow-lg transition-all duration-200 pointer-events-none ' +
    (isError ? 'bg-rose-600 text-white' : 'bg-slate-900 text-white border border-slate-700');
  pill.classList.remove('hidden');
  if (compactTimer) window.clearTimeout(compactTimer);
  compactTimer = window.setTimeout(() => pill.classList.add('hidden'), isError ? 5500 : 3800);
}

export function showBanner(type: 'error' | 'success', html: string): void {
  const el = document.getElementById('status-banner');
  if (type === 'error') {
    if (el) {
      el.className = 'mb-3 rounded-lg border p-2.5 text-xs bg-rose-50 border-rose-200 text-rose-800';
      el.innerHTML = html;
      el.classList.remove('hidden');
    }
    showCompactStatus('Có lỗi — xem chi tiết ở thông báo phía trên', true);
  } else {
    el?.classList.add('hidden');
    const plain = html.replace(/<[^>]+>/g, '').trim();
    showCompactStatus(plain.length > 64 ? plain.slice(0, 64) + '...' : plain, false);
  }
}

export function toggleSettingsMenu(e?: Event): void {
  e?.stopPropagation();
  closeDriveMenu();
  document.getElementById('settings-dropdown')?.classList.toggle('hidden');
}

export function closeSettingsMenu(): void {
  document.getElementById('settings-dropdown')?.classList.add('hidden');
}

export function toggleDriveMenu(e?: Event): void {
  e?.stopPropagation();
  closeSettingsMenu();
  document.getElementById('drive-dropdown')?.classList.toggle('hidden');
}

export function closeDriveMenu(): void {
  document.getElementById('drive-dropdown')?.classList.add('hidden');
}

export function toggleApiKeyVisibility(): void {
  const inp = document.getElementById('gemini-api-key') as HTMLInputElement | null;
  const btn = document.getElementById('btn-toggle-key-vis');
  if (!inp || !btn) return;
  if (inp.type === 'password') {
    inp.type = 'text';
    btn.textContent = 'Ẩn key';
  } else {
    inp.type = 'password';
    btn.textContent = 'Hiện key';
  }
}

export function applyTheme(theme: 'light' | 'dark'): void {
  const isDark = theme === 'dark';
  document.body.classList.toggle('dark-theme', isDark);
  const btn = document.getElementById('btn-theme-toggle');
  if (btn) btn.textContent = isDark ? '☀ Sáng' : '🌙 Tối';
  localStorage.setItem(STORAGE_KEYS.theme, theme);
}

export function toggleTheme(): void {
  const isDark = document.body.classList.contains('dark-theme');
  applyTheme(isDark ? 'light' : 'dark');
}

export function initUiChrome(): void {
  const savedTheme = localStorage.getItem(STORAGE_KEYS.theme) === 'dark' ? 'dark' : 'light';
  applyTheme(savedTheme);

  if (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  ) {
    document.getElementById('btn-install-pwa')?.classList.add('hidden');
  }

  document.addEventListener('click', (e) => {
    const target = e.target as Node;
    const dd = document.getElementById('settings-dropdown');
    const btn = document.getElementById('btn-settings-menu');
    if (dd && !dd.classList.contains('hidden') && !dd.contains(target) && !btn?.contains(target)) {
      dd.classList.add('hidden');
    }
    const ddd = document.getElementById('drive-dropdown');
    const dbtn = document.getElementById('btn-gdrive-quick');
    if (ddd && !ddd.classList.contains('hidden') && !ddd.contains(target) && !dbtn?.contains(target)) {
      ddd.classList.add('hidden');
    }
  });
}
