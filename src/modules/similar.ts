import type { QuestionItem } from '../types';
import { saveState, state } from '../state';
import { escapeHtml, escapeJsAttr } from '../utils';
import { parseId6, parseTexQuestions, toId6Pattern, detectType } from './id6';
import {
  calcSimilarity,
  callGeminiWithFallback,
  getCachedNorm,
  getPreferredModel,
  getSavedApiKey,
} from './aiAudit';
import { latexToLiveHtml, renderMath } from './latexPreview';
import { renderBank, selectBankPreview } from './bank';
import { showCompactStatus, updateBadges } from './ui';

let simSourceItem: QuestionItem | null = null;
let simGeneratedList: string[] = [];
let onInsertRawTex: ((tex: string) => void) | null = null;

export function setSimilarEditorBridge(fn: (tex: string) => void): void {
  onInsertRawTex = fn;
}

export function openSimilarModal(mode: 'generate' | 'search' = 'generate'): void {
  const item = state.bank.find((q) => q.uid === state.previewedBankUid);
  if (!item) {
    alert('Hãy chọn một câu hỏi trong Ngân hàng trước.');
    return;
  }
  simSourceItem = item;
  simGeneratedList = [];

  document.getElementById('similar-modal')?.classList.remove('hidden');

  const idEl = document.getElementById('sim-source-id');
  const snEl = document.getElementById('sim-source-snippet');
  if (idEl) idEl.textContent = item.id;
  if (snEl) snEl.textContent = (item.tex || '').replace(/\s+/g, ' ').slice(0, 140) + '...';

  const resBox = document.getElementById('sim-gen-results');
  if (resBox) {
    resBox.innerHTML =
      '<div class="text-center py-8 text-xs text-slate-400 border border-dashed rounded-xl">Bấm <b>✨ Bắt đầu tạo bằng Gemini AI</b> để sinh các câu hỏi tương tự có đầy đủ đáp án và lời giải chi tiết.</div>';
  }

  switchSimilarModalTab(mode);
}

export function closeSimilarModal(): void {
  document.getElementById('similar-modal')?.classList.add('hidden');
}

export function switchSimilarModalTab(mode: 'generate' | 'search'): void {
  const pGen = document.getElementById('sim-panel-generate');
  const pSearch = document.getElementById('sim-panel-search');
  const bGen = document.getElementById('sim-tab-gen');
  const bSearch = document.getElementById('sim-tab-search');
  if (mode === 'generate') {
    pGen?.classList.remove('hidden');
    pSearch?.classList.add('hidden');
    if (bGen) bGen.className = 'px-3 py-1.5 rounded-lg text-xs font-bold bg-violet-600 text-white';
    if (bSearch)
      bSearch.className =
        'px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-200 text-slate-700 hover:bg-slate-300';
  } else {
    pGen?.classList.add('hidden');
    pSearch?.classList.remove('hidden');
    if (bSearch) bSearch.className = 'px-3 py-1.5 rounded-lg text-xs font-bold bg-sky-600 text-white';
    if (bGen)
      bGen.className =
        'px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-200 text-slate-700 hover:bg-slate-300';
    renderSimilarBankSearch();
  }
}

export async function runGenerateSimilarAi(): Promise<void> {
  if (!simSourceItem) return;
  const apiKey = getSavedApiKey();
  if (!apiKey) {
    alert('Vui lòng mở mục "⚙ Cài đặt" ở góc trên bên phải để nhập Gemini API Key trước!');
    return;
  }

  const count = parseInt(
    (document.getElementById('sim-gen-count') as HTMLSelectElement | null)?.value || '2',
    10
  );
  const diff = (document.getElementById('sim-gen-diff') as HTMLSelectElement | null)?.value || 'same';
  const diffText =
    diff === 'easier'
      ? 'giảm nhẹ độ khó so với câu gốc'
      : diff === 'harder'
        ? 'tăng độ khó/vận dụng hơn một chút so với câu gốc'
        : 'giữ nguyên mức độ tư duy tương đương câu gốc';
  const preferredModel = getPreferredModel();

  const btn = document.getElementById('btn-run-sim-gen') as HTMLButtonElement | null;
  const resBox = document.getElementById('sim-gen-results');
  if (btn) btn.disabled = true;
  if (resBox) {
    resBox.innerHTML = `<div class="text-center py-8 text-xs text-violet-600 font-semibold">⏳ Đang tạo ${count} câu hỏi tương tự bằng Gemini AI...</div>`;
  }

  try {
    // Fixed: escaped backslashes properly so LaTeX commands reach Gemini intact!
    const prompt = `Bạn là giáo viên Toán chuyên soạn đề LaTeX chuẩn gói ex_test.
Hãy tạo ${count} câu hỏi TƯƠNG TỰ (thay đổi số liệu, hàm số hoặc bối cảnh nhưng cùng dạng toán, cùng cấu trúc trắc nghiệm/đúng-sai/trả lời ngắn, và ${diffText}) dựa trên câu gốc sau.
YÊU CẦU BẮT BUỘC:
- Giữ nguyên chuẩn môi trường \\begin{ex}%[${simSourceItem.id}] ... \\loigiai{...} \\end{ex}.
- Dùng \\heva{...} cho hệ phương trình/bất phương trình, \\, cho ngăn cách hàng nghìn, \\mathrm{e} cho cơ số e, \\mathrm{P} cho xác suất.
- Kiểm tra kỹ tính toán để đáp án \\True và lời giải hoàn toàn chính xác.
- Trả về DUY NHẤT JSON: {"questions": ["mã LaTeX câu 1", "mã LaTeX câu 2", ...]}

CÂU GỐC:
${simSourceItem.tex}`;

    const { parsed, usedModel } = await callGeminiWithFallback(apiKey, preferredModel, [{ text: prompt }]);
    const list = Array.isArray(parsed.questions) ? parsed.questions : [];
    if (!list.length) throw new Error('AI không trả về danh sách câu hỏi hợp lệ.');
    simGeneratedList = list.map((t) => String(t || '').trim()).filter(Boolean);
    renderGeneratedSimilarList(usedModel);
  } catch (err) {
    if (resBox) {
      resBox.innerHTML = `<div class="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs">Lỗi tạo câu tương tự: ${escapeHtml(err instanceof Error ? err.message : String(err))}</div>`;
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

function renderGeneratedSimilarList(usedModel = ''): void {
  const resBox = document.getElementById('sim-gen-results');
  if (!resBox) return;
  resBox.innerHTML = simGeneratedList
    .map(
      (tex, idx) => `
      <div class="bg-white rounded-xl border border-violet-200 p-3 shadow-sm space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span class="font-bold text-violet-800">✨ Câu tương tự #${idx + 1} ${usedModel ? `<span class="font-normal text-slate-400">(${escapeHtml(usedModel)})</span>` : ''}</span>
          <div class="flex items-center gap-1.5">
            <button onclick="copySimilarGenerated(${idx})" class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium">📋 Copy</button>
            <button onclick="insertSimilarToEditor(${idx})" class="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-medium">✏ Sang Soạn thảo</button>
            <button onclick="saveSimilarToBank(${idx})" class="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold">+ Lưu Ngân hàng</button>
          </div>
        </div>
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
          <div class="live-paper !p-3 !min-h-0 !shadow-none !border-slate-200 text-[13.5px] max-h-64 overflow-y-auto">${latexToLiveHtml(tex, false)}</div>
          <pre class="text-xs mono bg-slate-50 border border-slate-200 rounded-lg p-2.5 max-h-64 overflow-auto whitespace-pre-wrap">${escapeHtml(tex)}</pre>
        </div>
      </div>`
    )
    .join('');

  renderMath(resBox);
}

export function copySimilarGenerated(idx: number): void {
  if (!simGeneratedList[idx]) return;
  void navigator.clipboard
    .writeText(simGeneratedList[idx])
    .then(() => showCompactStatus('✓ Đã copy câu tương tự'));
}

export function insertSimilarToEditor(idx: number): void {
  const tex = simGeneratedList[idx];
  if (!tex) return;
  onInsertRawTex?.(tex);
  closeSimilarModal();
}

export function insertSimilarBankItem(uid: string): void {
  const q = state.bank.find((x) => x.uid === uid);
  if (!q) return;
  onInsertRawTex?.(q.tex);
  closeSimilarModal();
}

export function viewSimilarBankItem(uid: string): void {
  selectBankPreview(uid);
  closeSimilarModal();
}

export function saveSimilarToBank(idx: number): void {
  const tex = simGeneratedList[idx];
  if (!tex) return;
  const parsed = parseTexQuestions(tex, 'AI tạo tương tự');
  if (parsed.length) {
    state.bank.push(...parsed);
  } else {
    const idInfo = parseId6(tex);
    state.bank.push({
      uid: 'q_' + Math.random().toString(36).slice(2, 10),
      source: 'AI tạo tương tự',
      tex,
      id: idInfo.full !== 'CHUA_GAN_ID' ? idInfo.full : simSourceItem ? simSourceItem.id : 'CHUA_GAN_ID',
      chapter: simSourceItem ? simSourceItem.chapter : idInfo.chapter,
      lesson: simSourceItem ? simSourceItem.lesson : idInfo.lesson,
      level: simSourceItem ? simSourceItem.level : idInfo.level,
      type: detectType(tex),
      aiStatus: 'idle',
      aiSuggestedId: '',
      aiReason: '',
    });
  }
  saveState();
  updateBadges();
  renderBank();
  showCompactStatus('✓ Đã lưu câu tương tự vào Ngân hàng');
}

export function renderSimilarBankSearch(): void {
  const resBox = document.getElementById('sim-search-results');
  const sumEl = document.getElementById('sim-search-summary');
  if (!resBox || !simSourceItem) return;

  const onlySameId = !!(document.getElementById('chk-sim-search-sameid') as HTMLInputElement | null)
    ?.checked;
  const srcNorm = getCachedNorm(simSourceItem);
  const srcPat = toId6Pattern(simSourceItem.id);

  const matches: Array<{
    q: QuestionItem;
    textPct: number;
    score: number;
    sameExactPat: boolean;
    sameLesson: boolean;
  }> = [];

  for (const q of state.bank) {
    if (q.uid === simSourceItem.uid) continue;
    const qPat = toId6Pattern(q.id);
    const sameExactPat = !!srcPat && !!qPat && srcPat === qPat;
    const sameLesson =
      !!simSourceItem.lesson &&
      !!q.lesson &&
      simSourceItem.lesson === q.lesson &&
      simSourceItem.lesson !== 'Chưa gắn ID';
    const sameChapter =
      !!simSourceItem.chapter &&
      !!q.chapter &&
      simSourceItem.chapter === q.chapter &&
      simSourceItem.chapter !== 'Chưa gắn ID';

    if (onlySameId && !sameExactPat && !sameLesson) continue;

    const qNorm = getCachedNorm(q);
    const textSim = calcSimilarity(srcNorm.norm, srcNorm.grams, qNorm.norm, qNorm.grams);

    let bonus = 0;
    if (sameExactPat) bonus = 0.35;
    else if (sameLesson) bonus = 0.22;
    else if (sameChapter) bonus = 0.1;

    const totalScore = Math.min(1, textSim + bonus);
    if (totalScore >= 0.22 || sameExactPat || sameLesson) {
      matches.push({ q, textPct: Math.round(textSim * 100), score: totalScore, sameExactPat, sameLesson });
    }
  }

  matches.sort((a, b) => b.score - a.score);
  const top = matches.slice(0, 20);

  if (sumEl) {
    sumEl.textContent = top.length
      ? `Tìm thấy ${matches.length} câu tương tự trong Ngân hàng (hiển thị Top ${top.length}):`
      : 'Không tìm thấy câu hỏi tương tự nào trong Ngân hàng.';
  }

  if (!top.length) {
    resBox.innerHTML =
      '<div class="text-center py-8 text-xs text-slate-400 border border-dashed rounded-xl">Chưa có câu hỏi tương tự trong Ngân hàng. Bạn có thể chuyển sang tab <b>✨ Tạo câu tương tự (AI)</b>.</div>';
    return;
  }

  resBox.innerHTML = top
    .map(
      (m, idx) => `
      <div class="bg-white rounded-xl border border-slate-200 p-3 shadow-sm space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="font-bold text-slate-700">#${idx + 1}</span>
            <span class="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 mono font-semibold">${escapeHtml(m.q.id)}</span>
            ${m.sameExactPat ? '<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold">Cùng Dạng ID6</span>' : m.sameLesson ? '<span class="px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 font-medium">Cùng Bài</span>' : ''}
            <span class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-medium">Giống nội dung ${m.textPct}%</span>
          </div>
          <div class="flex items-center gap-1.5">
            <button onclick="viewSimilarBankItem('${escapeJsAttr(m.q.uid)}')" class="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium">👁 Xem</button>
            <button onclick="insertSimilarBankItem('${escapeJsAttr(m.q.uid)}')" class="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-medium">✏ Sang Soạn thảo</button>
          </div>
        </div>
        <div class="live-paper !p-3 !min-h-0 !shadow-none !border-slate-200 text-[13.5px] max-h-56 overflow-y-auto">${latexToLiveHtml(m.q.tex, false)}</div>
      </div>`
    )
    .join('');

  renderMath(resBox);
}
