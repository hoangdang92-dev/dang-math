import type { QuestionItem, QuestionLevel } from '../types';
import { saveState, state } from '../state';
import { escapeAttr, escapeHtml, escapeJsAttr } from '../utils';
import { getCachedNorm, normalizeForDuplicate, renderStaging } from './aiAudit';
import { renderBank } from './bank';
import { ensureId6CatalogLoaded, lookupId6Desc, toId6Pattern } from './id6';
import { renderMatrix } from './matrix';
import { showBanner, showCompactStatus, switchTab, updateBadges } from './ui';

const REPO_STORAGE_KEY = 'dangmath_auto_toanmath_repo';
const DEFAULT_REPO = 'hoangdang92-dev/auto-toanmath';
const DEFAULT_BRANCH = 'main';

interface RemoteExamMeta {
  uid: string;
  title: string;
  grade: string;
  examType: string;
  tags: string[];
  date: string;
  link: string;
  pdfUrl: string;
  texPath: string;
  warningsCount: number;
  questionCount: number;
  matrix?: {
    total?: number;
    levels?: Record<string, number>;
    chapters?: Record<string, number>;
    question_types?: Record<string, number>;
  };
}

interface RemoteBankFeed {
  app: string;
  source: string;
  version: number;
  updatedAt: string;
  totalExams: number;
  totalQuestions: number;
  exams: RemoteExamMeta[];
  questions: QuestionItem[];
}

interface RemoteStats {
  total_exams: number;
  clean_exams: number;
  clean_rate_pct: number;
  total_questions: number;
  total_todo_hinh: number;
  total_auto_fixes: number;
  total_refined_figures: number;
  levels: Record<string, number>;
  question_types: Record<string, number>;
  grades: Record<string, number>;
  exam_types: Record<string, number>;
  tags: Record<string, number>;
  chapters: Record<string, number>;
  top_id6: Record<string, number>;
  models: Record<string, number>;
}

let cachedExams: RemoteExamMeta[] = [];
let cachedStats: RemoteStats | null = null;
let onOpenFilesInEditor: ((files: File[]) => Promise<void>) | null = null;

export function setAutoToanMathEditorBridge(fn: (files: File[]) => Promise<void>): void {
  onOpenFilesInEditor = fn;
}

function getSafeRepoSlug(): string {
  const inp = document.getElementById('atm-repo-input') as HTMLInputElement | null;
  const raw = (inp?.value || localStorage.getItem(REPO_STORAGE_KEY) || DEFAULT_REPO).trim();
  const clean = raw.replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '');
  return /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(clean) ? clean : DEFAULT_REPO;
}

export function saveAutoToanMathRepo(): void {
  const repo = getSafeRepoSlug();
  localStorage.setItem(REPO_STORAGE_KEY, repo);
  const inp = document.getElementById('atm-repo-input') as HTMLInputElement | null;
  if (inp) inp.value = repo;
  showCompactStatus(`✓ Đã lưu repo ${repo}`);
}

function rawGithubUrl(repo: string, relPath: string): string {
  const cleanPath = relPath.replace(/^\/+/, '');
  return `https://raw.githubusercontent.com/${repo}/${DEFAULT_BRANCH}/${cleanPath}`;
}

function safeHttpsUrl(url: string): string {
  return /^https?:\/\//i.test(url) ? url : '#';
}

function setAtmStatus(elId: string, text: string, isError = false): void {
  const el = document.getElementById(elId);
  if (!el) return;
  el.textContent = text;
  el.className = isError ? 'text-xs text-rose-600 font-medium' : 'text-xs text-slate-600';
}

export function initAutoToanMathPanel(): void {
  const inp = document.getElementById('atm-repo-input') as HTMLInputElement | null;
  if (inp) {
    inp.value = localStorage.getItem(REPO_STORAGE_KEY) || DEFAULT_REPO;
  }
}

export function toggleAutoToanMathExams(): void {
  const box = document.getElementById('atm-exams-panel');
  if (!box) return;
  box.classList.toggle('hidden');
  if (!box.classList.contains('hidden') && cachedExams.length === 0) {
    void loadAutoToanMathExamsOnly();
  }
}

async function fetchBankFeed(): Promise<{ repo: string; feed: RemoteBankFeed }> {
  const repo = getSafeRepoSlug();
  const url = `${rawGithubUrl(repo, 'downloads/bank_feed.json')}?t=${Date.now()}`;
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`Không tải được bank_feed.json từ ${repo} (HTTP ${resp.status}).`);
  }
  const feed = (await resp.json()) as RemoteBankFeed;
  if (!feed || !Array.isArray(feed.questions)) {
    throw new Error('Dữ liệu bank_feed.json không đúng định dạng.');
  }
  cachedExams = Array.isArray(feed.exams) ? feed.exams : [];
  renderAutoToanMathExamsList();
  return { repo, feed };
}

export async function loadAutoToanMathExamsOnly(): Promise<void> {
  setAtmStatus('atm-sync-status', '⏳ Đang tải danh sách đề...');
  try {
    const { feed } = await fetchBankFeed();
    setAtmStatus('atm-sync-status', `✓ Đã nạp danh sách ${feed.totalExams} đề (${feed.totalQuestions} câu).`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    setAtmStatus('atm-sync-status', msg, true);
  }
}

export async function syncFromAutoToanMath(): Promise<void> {
  const btn = document.getElementById('btn-atm-sync') as HTMLButtonElement | null;
  if (btn) btn.disabled = true;
  setAtmStatus('atm-sync-status', '⏳ Đang đồng bộ từ GitHub...');

  try {
    const { repo, feed } = await fetchBankFeed();
    const routeAi = !!(document.getElementById('chk-route-ai') as HTMLInputElement | null)?.checked;
    const targetList = routeAi ? state.staging : state.bank;

    const existingUids = new Set<string>();
    const existingNorms = new Set<string>();
    for (const q of [...state.bank, ...state.staging]) {
      if (q.uid) existingUids.add(q.uid);
      existingNorms.add(getCachedNorm(q).norm);
    }

    let added = 0;
    let skippedDup = 0;

    for (const rawQ of feed.questions) {
      if (!rawQ || !rawQ.tex) continue;
      if (rawQ.uid && existingUids.has(rawQ.uid)) {
        skippedDup++;
        continue;
      }
      const norm = normalizeForDuplicate(rawQ.tex);
      if (norm.length >= 20 && existingNorms.has(norm)) {
        skippedDup++;
        continue;
      }

      const item: QuestionItem = {
        uid: rawQ.uid || 'atm_' + Math.random().toString(36).slice(2, 10),
        source: rawQ.source || 'auto-toanmath',
        tex: rawQ.tex,
        id: rawQ.id || 'CHUA_GAN_ID',
        chapter: rawQ.chapter || 'Chưa gắn ID',
        lesson: rawQ.lesson || 'Chưa gắn ID',
        level: rawQ.level || '',
        type: rawQ.type || 'OTHER',
        aiStatus: 'idle',
        aiSuggestedId: '',
        aiReason: '',
      };

      targetList.push(item);
      existingUids.add(item.uid);
      if (norm.length >= 20) existingNorms.add(norm);
      added++;
    }

    saveState();
    updateBadges();
    renderBank();
    renderStaging();

    const destLabel = routeAi ? 'Hàng chờ AI' : 'Ngân hàng ID6';
    setAtmStatus(
      'atm-sync-status',
      `✓ +${added} câu mới vào ${destLabel} (bỏ qua ${skippedDup} câu trùng) • ${feed.totalExams} đề từ ${repo}`
    );
    showBanner(
      'success',
      `Đồng bộ <b>${escapeHtml(repo)}</b> xong: thêm <b>${added} câu mới</b> vào <b>${destLabel}</b>, tự bỏ qua <b>${skippedDup} câu đã có</b>.`
    );
    showCompactStatus(`✓ Sync +${added} câu từ auto-toanmath`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    setAtmStatus('atm-sync-status', msg, true);
    showBanner('error', `Lỗi đồng bộ <b>auto-toanmath</b>: ${escapeHtml(msg)}`);
  } finally {
    if (btn) btn.disabled = false;
  }
}

export function renderAutoToanMathExamsList(): void {
  const box = document.getElementById('atm-exams-list');
  if (!box) return;

  if (!cachedExams.length) {
    box.innerHTML =
      '<div class="text-xs text-slate-400 text-center py-4">Chưa có danh sách đề. Bấm "Đồng bộ câu hỏi mới" hoặc "Xem danh sách đề gốc".</div>';
    return;
  }

  const rows = cachedExams
    .map((ex) => {
      const lv = ex.matrix?.levels || {};
      const lvStr = `${lv.N ?? 0}/${lv.H ?? 0}/${lv.V ?? 0}/${lv.C ?? 0}`;
      const warnBadge =
        ex.warningsCount === 0
          ? '<span class="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 font-semibold">OK</span>'
          : `<span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold">${ex.warningsCount} cảnh báo</span>`;
      const tagsHtml = (ex.tags || [])
        .map((t) => `<span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">${escapeHtml(t)}</span>`)
        .join(' ');
      const meta = [ex.grade, ex.examType].filter(Boolean).join(' • ');
      const safeLink = safeHttpsUrl(ex.link);

      return `
        <tr class="hover:bg-slate-50">
          <td class="border-t p-2 whitespace-nowrap text-slate-500">${escapeHtml(ex.date)}</td>
          <td class="border-t p-2">
            <div class="font-medium text-slate-800">${escapeHtml(ex.title)}</div>
            <div class="flex flex-wrap items-center gap-1 mt-1 text-[10px]">
              ${meta ? `<span class="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700">${escapeHtml(meta)}</span>` : ''}
              ${tagsHtml}
            </div>
          </td>
          <td class="border-t p-2 text-center mono whitespace-nowrap">${escapeHtml(lvStr)}</td>
          <td class="border-t p-2 text-center whitespace-nowrap">${warnBadge}</td>
          <td class="border-t p-2 text-right whitespace-nowrap space-x-1">
            <a href="${escapeAttr(safeLink)}" target="_blank" rel="noopener noreferrer" class="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px]">Bài gốc</a>
            <button onclick="openAutoToanMathExamInEditor('${escapeJsAttr(ex.texPath)}')" class="px-2 py-1 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-medium">Mở Editor</button>
          </td>
        </tr>`;
    })
    .join('');

  box.innerHTML = `
    <div class="overflow-x-auto border border-slate-200 rounded-lg">
      <table class="w-full text-xs">
        <thead class="bg-slate-100 text-slate-600">
          <tr>
            <th class="p-2 text-left">Ngày</th>
            <th class="p-2 text-left">Tên đề &amp; Thẻ</th>
            <th class="p-2 text-center">N/H/V/C</th>
            <th class="p-2 text-center">Kiểm tra</th>
            <th class="p-2 text-right">Thao tác</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

export async function openAutoToanMathExamInEditor(texPath: string): Promise<void> {
  if (!texPath) return;
  const repo = getSafeRepoSlug();
  showCompactStatus('⏳ Đang tải file .tex...');
  try {
    const resp = await fetch(`${rawGithubUrl(repo, texPath)}?t=${Date.now()}`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const content = await resp.text();
    const fileName = texPath.split('/').pop() || 'auto_exam.tex';
    const file = new File([content], fileName, { type: 'text/plain;charset=utf-8' });
    if (onOpenFilesInEditor) {
      await onOpenFilesInEditor([file]);
      switchTab('editor');
      showCompactStatus(`✓ Đã mở ${fileName}`);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    showBanner('error', `Không tải được file <b>${escapeHtml(texPath)}</b>: ${escapeHtml(msg)}`);
  }
}

export async function loadAutoToanMathStats(): Promise<void> {
  const btn = document.getElementById('btn-atm-stats') as HTMLButtonElement | null;
  if (btn) btn.disabled = true;
  setAtmStatus('atm-stats-status', '⏳ Đang tải thống kê...');

  try {
    await ensureId6CatalogLoaded();
    const repo = getSafeRepoSlug();
    const resp = await fetch(`${rawGithubUrl(repo, 'stats.json')}?t=${Date.now()}`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status} khi đọc stats.json`);
    cachedStats = (await resp.json()) as RemoteStats;
    renderAutoToanMathStatsPanel();
    setAtmStatus('atm-stats-status', `✓ Dữ liệu từ ${repo} (${cachedStats.total_exams} đề / ${cachedStats.total_questions} câu)`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    setAtmStatus('atm-stats-status', msg, true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

export function addTrendId6ToMatrix(id6: string): void {
  const clean = id6.trim().toUpperCase();
  const pat = toId6Pattern(clean);
  const levelMatch = clean.match(/^[0126789][CDHKVTL][0-9A-Z]([NHVC])[0-9A-Z]-\d{1,2}$/);
  const level = (levelMatch ? levelMatch[1] : '') as QuestionLevel;
  const label = lookupId6Desc(clean) || clean;

  state.matrixRows.push({
    label,
    prefix: pat || clean,
    type: 'ABCD',
    level,
    count: 1,
  });
  saveState();
  renderMatrix();
  showCompactStatus(`✓ Đã thêm ${clean} vào ma trận`);
}

function renderAutoToanMathStatsPanel(): void {
  const container = document.getElementById('atm-stats-body');
  if (!container || !cachedStats) return;

  const s = cachedStats;
  const lv = s.levels || {};
  const lvTotal = (lv.N || 0) + (lv.H || 0) + (lv.V || 0) + (lv.C || 0) + (lv['?'] || 0) || 1;
  const pct = (n: number) => Math.round(((n || 0) / lvTotal) * 100);

  const topId6Html = Object.entries(s.top_id6 || {})
    .slice(0, 12)
    .map(([code, cnt]) => {
      const desc = lookupId6Desc(code) || 'Bấm để thêm vào ma trận';
      return `<button type="button" onclick="addTrendId6ToMatrix('${escapeJsAttr(code)}')" title="${escapeAttr(desc)}" class="px-2 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 text-[11px] mono transition">+ ${escapeHtml(code)} <span class="text-indigo-500 font-semibold">(${cnt})</span></button>`;
    })
    .join('');

  const tagsHtml = Object.entries(s.tags || {})
    .map(([t, cnt]) => `<span class="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px]">${escapeHtml(t)} (${cnt})</span>`)
    .join(' ');

  const gradesStr = Object.entries(s.grades || {})
    .map(([k, v]) => `${escapeHtml(k)}: <b>${v}</b>`)
    .join(' • ');

  container.innerHTML = `
    <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
      <div class="bg-slate-50 border border-slate-200 rounded-lg p-2.5">
        <div class="text-slate-500 text-[11px]">Tổng số đề</div>
        <div class="text-lg font-bold text-slate-800">${s.total_exams}</div>
      </div>
      <div class="bg-emerald-50 border border-emerald-200 rounded-lg p-2.5">
        <div class="text-emerald-700 text-[11px]">Đề sạch (0 lỗi)</div>
        <div class="text-lg font-bold text-emerald-700">${s.clean_exams} <span class="text-xs font-medium">(${s.clean_rate_pct}%)</span></div>
      </div>
      <div class="bg-indigo-50 border border-indigo-200 rounded-lg p-2.5">
        <div class="text-indigo-700 text-[11px]">Tổng câu hỏi</div>
        <div class="text-lg font-bold text-indigo-800">${s.total_questions}</div>
      </div>
      <div class="bg-amber-50 border border-amber-200 rounded-lg p-2.5">
        <div class="text-amber-700 text-[11px]">Auto-fix / TikZ L2</div>
        <div class="text-lg font-bold text-amber-800">${s.total_auto_fixes || 0} / ${s.total_refined_figures || 0}</div>
      </div>
    </div>

    <div class="space-y-1.5 text-xs">
      <div class="flex flex-wrap items-center justify-between gap-2 text-slate-600">
        <span><b>Phân bố mức độ:</b> N ${lv.N || 0} (${pct(lv.N)}%) • H ${lv.H || 0} (${pct(lv.H)}%) • V ${lv.V || 0} (${pct(lv.V)}%) • C ${lv.C || 0} (${pct(lv.C)}%)</span>
        <span>${gradesStr}</span>
      </div>
      <div class="w-full h-3 rounded-full overflow-hidden flex bg-slate-200">
        <div style="width:${pct(lv.N)}%" class="bg-emerald-500" title="Nhận biết: ${lv.N || 0}"></div>
        <div style="width:${pct(lv.H)}%" class="bg-sky-500" title="Thông hiểu: ${lv.H || 0}"></div>
        <div style="width:${pct(lv.V)}%" class="bg-amber-500" title="Vận dụng: ${lv.V || 0}"></div>
        <div style="width:${pct(lv.C)}%" class="bg-rose-500" title="Vận dụng cao: ${lv.C || 0}"></div>
      </div>
    </div>

    ${tagsHtml ? `<div class="flex flex-wrap items-center gap-1.5 text-xs"><span class="text-slate-500 font-medium">Thẻ nổi bật:</span> ${tagsHtml}</div>` : ''}

    ${topId6Html ? `<div class="space-y-1.5"><div class="text-xs font-medium text-slate-700">Top mã ID6 ra thi nhiều nhất <span class="text-slate-400 font-normal">(bấm để thêm nhanh vào ma trận)</span>:</div><div class="flex flex-wrap gap-1.5">${topId6Html}</div></div>` : ''}
  `;
}
