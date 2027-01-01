import { saveState, state } from '../state';
import { escapeHtml, fileToBase64 } from '../utils';
import { callGeminiWithFallback, getPreferredModel, getSavedApiKey } from './aiAudit';
import { buildSmartCatalogForQuestion, parseTexQuestions } from './id6';
import { latexToLiveHtml, renderMath } from './latexPreview';
import { showCompactStatus, switchBankSubTab, switchTab, updateBadges } from './ui';

let selectedOcrFile: { name: string; mimeType: string; base64: string; previewUrl: string | null } | null = null;
let insertOcrFn: ((tex: string) => void) | null = null;
let onBankUpdatedFn: (() => void) | null = null;

export function setOcrHooks(hooks: {
  onInsertEditor: (tex: string) => void;
  onBankUpdated: () => void;
}): void {
  insertOcrFn = hooks.onInsertEditor;
  onBankUpdatedFn = hooks.onBankUpdated;
}

export function openOcrModal(): void {
  document.getElementById('ocr-modal')?.classList.remove('hidden');
}

export function closeOcrModal(): void {
  document.getElementById('ocr-modal')?.classList.add('hidden');
}

function updateOcrFileBadge(): void {
  const info = document.getElementById('ocr-file-info');
  const thumb = document.getElementById('ocr-image-preview') as HTMLImageElement | null;
  if (!selectedOcrFile) {
    if (info) info.textContent = 'Chưa chọn ảnh / PDF. Có thể kéo thả hoặc bấm Ctrl+V để dán ảnh chụp màn hình!';
    if (thumb) {
      thumb.src = '';
      thumb.classList.add('hidden');
    }
    return;
  }
  if (info) {
    info.innerHTML = `Đã nạp: <b>${escapeHtml(selectedOcrFile.name)}</b> <span class="text-slate-400">(${escapeHtml(selectedOcrFile.mimeType)})</span>`;
  }
  if (thumb) {
    if (selectedOcrFile.previewUrl && selectedOcrFile.mimeType.startsWith('image/')) {
      thumb.src = selectedOcrFile.previewUrl;
      thumb.classList.remove('hidden');
    } else {
      thumb.src = '';
      thumb.classList.add('hidden');
    }
  }
}

export async function handleOcrFile(file: File | null): Promise<void> {
  if (!file) return;
  if (selectedOcrFile?.previewUrl) URL.revokeObjectURL(selectedOcrFile.previewUrl);
  const base64 = await fileToBase64(file);
  const mimeType = file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/png');
  const previewUrl = mimeType.startsWith('image/') ? URL.createObjectURL(file) : null;
  selectedOcrFile = { name: file.name, mimeType, base64, previewUrl };
  updateOcrFileBadge();
  showCompactStatus(`✓ Đã nạp ảnh/PDF: ${file.name}`);
}

export function initOcrPasteListener(): void {
  window.addEventListener('paste', (e) => {
    const modal = document.getElementById('ocr-modal');
    if (!modal || modal.classList.contains('hidden')) return;
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        const blob = item.getAsFile();
        if (blob) {
          e.preventDefault();
          const f = new File([blob], `clipboard_${Date.now()}.png`, { type: blob.type || 'image/png' });
          void handleOcrFile(f);
          break;
        }
      }
    }
  });
}

export function renderOcrPreview(): void {
  const ta = document.getElementById('ocr-output-tex') as HTMLTextAreaElement | null;
  const pv = document.getElementById('ocr-live-preview');
  if (!ta || !pv) return;
  if (!ta.value.trim()) {
    pv.innerHTML = '<div class="text-xs text-slate-400 text-center py-8">Xem trước công thức KaTeX sẽ hiện ở đây.</div>';
    return;
  }
  pv.innerHTML = latexToLiveHtml(ta.value, false);
  renderMath(pv);
}

export async function runOcrConvert(): Promise<void> {
  if (!selectedOcrFile) {
    alert('Hãy chọn file ảnh/PDF hoặc dán ảnh chụp màn hình (Ctrl+V) trước!');
    return;
  }
  const apiKey = getSavedApiKey();
  if (!apiKey) {
    alert('Vui lòng mở mục "⚙ Cài đặt" ở góc trên bên phải để nhập Gemini API Key trước!');
    return;
  }

  const btn = document.getElementById('btn-run-ocr') as HTMLButtonElement | null;
  const statusEl = document.getElementById('ocr-status');
  const ta = document.getElementById('ocr-output-tex') as HTMLTextAreaElement | null;
  const gradeHint = (document.getElementById('ocr-grade-hint') as HTMLSelectElement | null)?.value || 'auto';
  const genSol = !!(document.getElementById('chk-ocr-solution') as HTMLInputElement | null)?.checked;
  const autoId6 = !!(document.getElementById('chk-ocr-id6') as HTMLInputElement | null)?.checked;

  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Đang chuyển đổi...';
  }
  if (statusEl) {
    statusEl.className = 'text-xs text-indigo-700 font-medium';
    statusEl.textContent = `Đang đọc "${selectedOcrFile.name}" bằng Gemini Vision...`;
  }

  try {
    let catalogHint = '';
    if (autoId6) {
      catalogHint = await buildSmartCatalogForQuestion(gradeHint, {
        uid: 'tmp',
        source: selectedOcrFile.name,
        tex: '',
        id: 'CHUA_GAN_ID',
        chapter: '',
        lesson: '',
        level: '',
        type: 'OTHER',
        aiStatus: 'idle',
        aiSuggestedId: '',
        aiReason: '',
      });
    }

    const prompt = `Bạn là chuyên gia gõ LaTeX ex_test cho giáo viên Toán Việt Nam.
Hãy đọc toàn bộ đề thi/câu hỏi trong ảnh hoặc PDF đính kèm và chuyển thành mã LaTeX chuẩn gói \`ex_test\`:
- Câu trắc nghiệm 4 lựa chọn dùng \`\\begin{ex} ... \\choice {\\True ...} {...} {...} {...} \\loigiai{...} \\end{ex}\`
- Câu Đúng/Sai 4 ý dùng \`\\begin{ex} ... \\choiceTF {\\True ...} {...} {...} {...} \\loigiai{...} \\end{ex}\`
- Câu trả lời ngắn dùng \`\\begin{ex} ... \\shortans{...} \\loigiai{...} \\end{ex}\`
- Câu tự luận dùng \`\\begin{bt} ... \\loigiai{...} \\end{bt}\`
- Phân số dùng \`\\dfrac{...}{...}\`, hệ phương trình dùng \`\\heva{...}\`, tuyển dùng \`\\hoac{...}\`.
- ${genSol ? 'Nếu ảnh/PDF chưa có lời giải, hãy tự giải chi tiết, chính xác trong \\loigiai{...}.' : 'Chỉ giữ lời giải nếu có sẵn trong ảnh/PDF (nếu không thì để \\loigiai{}).'}
- Nếu có bảng số liệu, dùng \`\\begin{center}\\begin{tabular}{|c|...|}\\hline ... \\\\ \\hline\\end{tabular}\\end{center}\`.
- Nếu có hình vẽ/đồ thị, ghi chú gọn bằng comment \`% TODO: hình vẽ ...\`.
${autoId6 ? `- Gắn thẻ mã ID6 ngay phía trên mỗi câu theo định dạng \`%[LớpMônChươngMứcBài-Dạng]\` (mức N/H/V/C). Danh mục ID6 chương trình mới tham khảo:\n${catalogHint.slice(0, 6000)}` : ''}

Trả về DUY NHẤT JSON hợp lệ:
{
  "latex": "<mã LaTeX ex_test đầy đủ, escape newline chuẩn JSON>",
  "count": <số câu hỏi chuyển đổi>,
  "note": "<tóm tắt ngắn gọn tiếng Việt>"
}`;

    const { parsed, usedModel } = await callGeminiWithFallback(apiKey, getPreferredModel(), [
      { text: prompt },
      { inlineData: { mimeType: selectedOcrFile.mimeType, data: selectedOcrFile.base64 } },
    ]);

    const outTex = String(parsed.latex || '').trim();
    if (!outTex) throw new Error('AI không trả về mã LaTeX hợp lệ.');
    if (ta) ta.value = outTex;
    renderOcrPreview();
    if (statusEl) {
      statusEl.className = 'text-xs text-emerald-700 font-medium';
      statusEl.textContent = `✓ Đã chuyển ${String(parsed.count || '?')} câu (${usedModel}). ${String(parsed.note || '')}`;
    }
    showCompactStatus(`✓ Chuyển ảnh/PDF → LaTeX xong (${usedModel})`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (statusEl) {
      statusEl.className = 'text-xs text-rose-600 font-medium';
      statusEl.textContent = `Lỗi: ${msg}`;
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '✨ Chuyển sang LaTeX ex_test';
    }
  }
}

export function insertOcrToEditor(): void {
  const ta = document.getElementById('ocr-output-tex') as HTMLTextAreaElement | null;
  if (!ta?.value.trim()) {
    alert('Chưa có mã LaTeX kết quả để chèn.');
    return;
  }
  insertOcrFn?.(ta.value.trim());
  closeOcrModal();
}

export function importOcrToBank(toStaging: boolean): void {
  const ta = document.getElementById('ocr-output-tex') as HTMLTextAreaElement | null;
  if (!ta?.value.trim()) {
    alert('Chưa có mã LaTeX kết quả.');
    return;
  }
  const sourceName = selectedOcrFile?.name || 'ocr_import.tex';
  const items = parseTexQuestions(ta.value, sourceName);
  if (!items.length) {
    alert('Không tìm thấy khối \\begin{ex}...\\end{ex} hoặc \\begin{bt}...\\end{bt} trong kết quả.');
    return;
  }
  if (toStaging) {
    state.staging.push(...items);
    saveState();
    updateBadges();
    closeOcrModal();
    switchTab('bank');
    switchBankSubTab('ai');
    showCompactStatus(`✓ Đã chuyển ${items.length} câu sang Kiểm duyệt AI`);
  } else {
    state.bank.push(...items);
    saveState();
    updateBadges();
    onBankUpdatedFn?.();
    closeOcrModal();
    switchTab('bank');
    switchBankSubTab('bank');
    showCompactStatus(`✓ Đã nạp ${items.length} câu vào Ngân hàng ID6`);
  }
}

export async function copyOcrOutput(): Promise<void> {
  const ta = document.getElementById('ocr-output-tex') as HTMLTextAreaElement | null;
  if (!ta?.value.trim()) return;
  try {
    await navigator.clipboard.writeText(ta.value);
    showCompactStatus('✓ Đã copy mã LaTeX');
  } catch {
    showCompactStatus('Không thể copy tự động', true);
  }
}
