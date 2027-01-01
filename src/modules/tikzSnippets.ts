import { escapeHtml } from '../utils';
import { showCompactStatus } from './ui';

export type TikzCategory = 'all' | '3d' | 'calculus' | 'plane' | 'stats';

export interface TikzSnippet {
  id: string;
  cat: Exclude<TikzCategory, 'all'>;
  catLabel: string;
  title: string;
  desc: string;
  packages?: string;
  code: string;
}

export const TIKZ_SNIPPETS: TikzSnippet[] = [
  {
    id: 'pyramid-sabcd',
    cat: '3d',
    catLabel: 'Hình học 3D',
    title: 'Hình chóp S.ABCD (đáy HBH tâm O, M/N trung điểm)',
    desc: 'Góc nhìn thoáng, nét khuất AD/CD/SD chuẩn, không bị chồng nhãn O–D–N như góc chiếu mặc định.',
    packages: 'tikz',
    code: String.raw`\begin{tikzpicture}[scale=0.85, font=\footnotesize, line join=round, line cap=round, >=stealth]
  \path
    (0,0) coordinate (A)
    (1.8,-1.5) coordinate (B)
    (5.2,-1.5) coordinate (C)
    ($(A)+(C)-(B)$) coordinate (D)
    ($(A)!0.5!(C)$) coordinate (O)
    ($(O)+(0.25,4.1)$) coordinate (S)
    ($(S)!0.5!(B)$) coordinate (M)
    ($(S)!0.5!(C)$) coordinate (N);
  % Các nét khuất (phía sau mặt SAB, SBC)
  \draw[dashed] (A)--(D)--(C) (S)--(D) (A)--(C) (B)--(D) (S)--(O) (O)--(N);
  % Các nét nhìn thấy
  \draw (S)--(A)--(B)--(C)--(S)--(B) (M)--(N) (O)--(M);
  % Chấm điểm và neo nhãn tách bạch
  \foreach \p/\g in {S/above, A/left, B/below left, C/below right, D/above right, O/below, M/left, N/right}
    \fill (\p) circle (1.3pt) node[\g]{$\p$};
\end{tikzpicture}`,
  },
  {
    id: 'pyramid-sabc',
    cat: '3d',
    catLabel: 'Hình học 3D',
    title: 'Hình chóp S.ABC có SA ⊥ (ABC)',
    desc: 'Gồm ký hiệu góc vuông tại A cho cả SA ⊥ AB và SA ⊥ AC.',
    packages: 'tikz',
    code: String.raw`\begin{tikzpicture}[scale=0.85, font=\footnotesize, line join=round, line cap=round, >=stealth]
  \path
    (0,0) coordinate (A)
    (1.5,-1.6) coordinate (B)
    (4.3,-0.2) coordinate (C)
    (0,3.2) coordinate (S);
  \draw[dashed] (A)--(C);
  \draw (S)--(A)--(B)--(C)--(S)--(B);
  \draw ($(A)+(0,0.28)$)--($(A)+(0.2,0.06)$)--($(A)+(0.2,-0.22)$);
  \draw ($(A)+(0,0.28)$)--($(A)+(0.28,0.26)$)--($(A)+(0.28,-0.02)$);
  \foreach \p/\g in {S/above, A/left, B/below, C/right}
    \fill (\p) circle (1.3pt) node[\g]{$\p$};
\end{tikzpicture}`,
  },
  {
    id: 'prism-abc',
    cat: '3d',
    catLabel: 'Hình học 3D',
    title: 'Lăng trụ đứng ABC.A\'B\'C\'',
    desc: 'Đáy tam giác, 3 cạnh bên thẳng đứng, tự tính tọa độ đáy trên bằng phép cộng vectơ.',
    packages: 'tikz (calc)',
    code: String.raw`\begin{tikzpicture}[scale=0.85, font=\footnotesize, line join=round, line cap=round, >=stealth]
  \def\h{3.2}
  \path
    (0,0) coordinate (A)
    (1.6,-1.4) coordinate (B)
    (4.2,-0.3) coordinate (C)
    ($(A)+(0,\h)$) coordinate (A')
    ($(B)+(0,\h)$) coordinate (B')
    ($(C)+(0,\h)$) coordinate (C');
  \draw[dashed] (A)--(C);
  \draw (A)--(B)--(C) (A')--(B')--(C')--cycle (A)--(A') (B)--(B') (C)--(C');
  \foreach \p/\g in {A/left, B/below, C/right, A'/left, B'/below left, C'/right}
    \fill (\p) circle (1.3pt) node[\g]{$\p$};
\end{tikzpicture}`,
  },
  {
    id: 'cube-abcd',
    cat: '3d',
    catLabel: 'Hình học 3D',
    title: 'Hình lập phương / hình hộp ABCD.A\'B\'C\'D\'',
    desc: 'Dựng sẵn 8 đỉnh với nét đứt AB, AD, AA\' rõ ràng.',
    packages: 'tikz (calc)',
    code: String.raw`\begin{tikzpicture}[scale=0.78, font=\footnotesize, line join=round, line cap=round, >=stealth]
  \path
    (0,0) coordinate (A)
    (-1.4,-1.2) coordinate (B)
    (2.3,-1.2) coordinate (C)
    ($(A)+(C)-(B)$) coordinate (D)
    ($(A)+(0,2.8)$) coordinate (A')
    ($(B)+(0,2.8)$) coordinate (B')
    ($(C)+(0,2.8)$) coordinate (C')
    ($(D)+(0,2.8)$) coordinate (D');
  \draw[dashed] (A)--(B) (A)--(D) (A)--(A');
  \draw (B)--(C)--(D) (A')--(B')--(C')--(D')--cycle (B)--(B') (C)--(C') (D)--(D');
  \foreach \p/\g in {A/above right, B/below left, C/below right, D/right, A'/above, B'/left, C'/below right, D'/above right}
    \fill (\p) circle (1.3pt) node[\g]{$\p$};
\end{tikzpicture}`,
  },
  {
    id: 'oxyz-axes',
    cat: '3d',
    catLabel: 'Hình học 3D',
    title: 'Hệ trục tọa độ Oxyz',
    desc: 'Trục chuẩn SGK với x hướng chếch xuống trái, y sang phải, z thẳng đứng.',
    packages: 'tikz',
    code: String.raw`\begin{tikzpicture}[scale=0.85, font=\footnotesize, >=stealth]
  \draw[->] (0,0) -- (-1.6,-1.2) node[below left]{$x$};
  \draw[->] (0,0) -- (3.4,0) node[right]{$y$};
  \draw[->] (0,0) -- (0,2.8) node[above]{$z$};
  \fill (0,0) circle (1.3pt) node[above left]{$O$};
\end{tikzpicture}`,
  },
  {
    id: 'bbt-cubic',
    cat: 'calculus',
    catLabel: 'Giải tích / BBT',
    title: 'Bảng biến thiên hàm bậc 3 (tkz-tab)',
    desc: 'Mẫu chuẩn cho hàm y = x³ - 3x + 2 với đầy đủ dòng x, y\', y và mũi tên.',
    packages: 'tkz-tab',
    code: String.raw`\begin{tikzpicture}
  \tkzTabInit[nocadre=false, lgt=1.2, espcl=2.5, deltacl=0.6]
    {$x$/0.7, $y'$/0.7, $y$/2}
    {$-\infty$, $-1$, $1$, $+\infty$}
  \tkzTabLine{,+,0,-,0,+,}
  \tkzTabVar{-/$-\infty$, +/$4$, -/$0$, +/$+\infty$}
\end{tikzpicture}`,
  },
  {
    id: 'bbt-rational',
    cat: 'calculus',
    catLabel: 'Giải tích / BBT',
    title: 'Bảng biến thiên hàm phân thức (tiệm cận đứng)',
    desc: 'Mẫu chuẩn có vạch đôi d tại x = 1 và giới hạn -∞ / +∞ hai bên tiệm cận.',
    packages: 'tkz-tab',
    code: String.raw`\begin{tikzpicture}
  \tkzTabInit[nocadre=false, lgt=1.2, espcl=3, deltacl=0.6]
    {$x$/0.7, $y'$/0.7, $y$/2}
    {$-\infty$, $1$, $+\infty$}
  \tkzTabLine{,-,d,-,}
  \tkzTabVar{+/$2$, -D+/$-\infty$/$+\infty$, -/$2$}
\end{tikzpicture}`,
  },
  {
    id: 'sign-table',
    cat: 'calculus',
    catLabel: 'Giải tích / BBT',
    title: 'Bảng xét dấu f\'(x) (tkz-tab)',
    desc: 'Dùng nhanh cho câu hỏi đếm số cực trị hoặc tìm khoảng đồng biến / nghịch biến.',
    packages: 'tkz-tab',
    code: String.raw`\begin{tikzpicture}
  \tkzTabInit[nocadre=false, lgt=1.4, espcl=2, deltacl=0.5]
    {$x$/0.7, $f'(x)$/0.7}
    {$-\infty$, $-2$, $0$, $3$, $+\infty$}
  \tkzTabLine{,+,0,-,0,-,0,+,}
\end{tikzpicture}`,
  },
  {
    id: 'graph-cubic',
    cat: 'calculus',
    catLabel: 'Giải tích / BBT',
    title: 'Đồ thị hàm bậc 3 (clip + plot)',
    desc: 'Tự cắt gọn trong khung trục Oxy, mũi tên mượt, kèm điểm cực trị nét đứt.',
    packages: 'tikz',
    code: String.raw`\begin{tikzpicture}[scale=0.8, font=\footnotesize, >=stealth]
  \draw[->] (-2.8,0) -- (2.9,0) node[below]{$x$};
  \draw[->] (0,-1.8) -- (0,4.8) node[left]{$y$};
  \node[below left] at (0,0) {$O$};
  \begin{scope}
    \clip (-2.5,-1.5) rectangle (2.6,4.5);
    \draw[thick, smooth, samples=120, domain=-2.4:2.4] plot (\x, {(\x)^3 - 3*(\x) + 2});
  \end{scope}
  \draw[dashed] (-1,0) node[below]{$-1$} |- (0,4) node[right]{$4$};
  \draw[dashed] (1,0) node[below]{$1$} -- (1,0);
  \fill (-1,4) circle (1.3pt) (1,0) circle (1.3pt);
\end{tikzpicture}`,
  },
  {
    id: 'graph-rational',
    cat: 'calculus',
    catLabel: 'Giải tích / BBT',
    title: 'Đồ thị hàm phân thức y = (2x-1)/(x-1)',
    desc: 'Gồm 2 nhánh đồ thị và 2 đường tiệm cận nét đứt x = 1, y = 2.',
    packages: 'tikz',
    code: String.raw`\begin{tikzpicture}[scale=0.72, font=\footnotesize, >=stealth]
  \draw[->] (-3.5,0) -- (5.2,0) node[below]{$x$};
  \draw[->] (0,-3.2) -- (0,5.8) node[left]{$y$};
  \node[below left] at (0,0) {$O$};
  \draw[dashed] (1,-3) -- (1,5.5);
  \draw[dashed] (-3.2,2) -- (4.9,2);
  \begin{scope}
    \clip (-3.2,-2.9) rectangle (4.9,5.5);
    \draw[thick, smooth, samples=100, domain=-3.2:0.75] plot (\x, {(2*(\x)-1)/((\x)-1)});
    \draw[thick, smooth, samples=100, domain=1.25:4.9] plot (\x, {(2*(\x)-1)/((\x)-1)});
  \end{scope}
  \node[below left] at (1,0) {$1$};
  \node[above left] at (0,2) {$2$};
\end{tikzpicture}`,
  },
  {
    id: 'trig-circle',
    cat: 'plane',
    catLabel: 'Hình học phẳng',
    title: 'Đường tròn lượng giác',
    desc: 'Vẽ sẵn trục cos/sin, điểm gốc A(1;0), góc α và hình chiếu cos α, sin α.',
    packages: 'tikz',
    code: String.raw`\begin{tikzpicture}[scale=1.6, font=\footnotesize, >=stealth]
  \draw[->] (-1.3,0) -- (1.4,0) node[below]{$\cos$};
  \draw[->] (0,-1.3) -- (0,1.4) node[left]{$\sin$};
  \draw[thick] (0,0) circle (1);
  \coordinate (M) at (40:1);
  \draw (0,0) -- (M);
  \draw[dashed] (M) -- ({cos(40)},0) node[below]{$\cos\alpha$};
  \draw[dashed] (M) -- (0,{sin(40)}) node[left]{$\sin\alpha$};
  \draw[->] (0.28,0) arc (0:40:0.28) node[midway,right]{$\alpha$};
  \fill (M) circle (1pt) node[above right]{$M$};
  \node[below left] at (0,0) {$O$};
\end{tikzpicture}`,
  },
  {
    id: 'plane-triangle-circle',
    cat: 'plane',
    catLabel: 'Hình học phẳng',
    title: 'Tam giác ABC có đường cao AH & trung điểm M',
    desc: 'Ký hiệu góc vuông tại H và đánh dấu hai đoạn BM = MC.',
    packages: 'tikz (calc)',
    code: String.raw`\begin{tikzpicture}[scale=0.9, font=\footnotesize, line join=round, line cap=round]
  \path
    (0,0) coordinate (B)
    (5,0) coordinate (C)
    (1.6,3.1) coordinate (A)
    (1.6,0) coordinate (H)
    ($(B)!0.5!(C)$) coordinate (M);
  \draw (A)--(B)--(C)--cycle (A)--(H) (A)--(M);
  \draw ($(H)+(0,0.25)$)--($(H)+(0.25,0.25)$)--($(H)+(0.25,0)$);
  \foreach \p/\g in {A/above, B/below left, C/below right, H/below, M/below}
    \fill (\p) circle (1.3pt) node[\g]{$\p$};
\end{tikzpicture}`,
  },
  {
    id: 'table-frequency',
    cat: 'stats',
    catLabel: 'Bảng / Thống kê',
    title: 'Bảng tần số ghép nhóm (6 cột)',
    desc: 'Mẫu chuẩn cho bài Toán Thống kê 11–12, hiển thị đẹp trên cả Live Preview lẫn PDF.',
    packages: 'tabular',
    code: String.raw`\begin{center}
\begin{tabular}{|c|c|c|c|c|c|}
\hline
Nhóm & $[150; 155)$ & $[155; 160)$ & $[160; 165)$ & $[165; 170)$ & $[170; 175)$ \\
\hline
Tần số & $5$ & $12$ & $15$ & $6$ & $2$ \\
\hline
\end{tabular}
\end{center}`,
  },
  {
    id: 'bar-chart',
    cat: 'stats',
    catLabel: 'Bảng / Thống kê',
    title: 'Biểu đồ cột tần số (pgfplots)',
    desc: 'Biểu đồ cột tự ghi giá trị trên đầu mỗi cột.',
    packages: 'pgfplots',
    code: String.raw`\begin{tikzpicture}
  \begin{axis}[
    ybar,
    width=9cm, height=5.5cm,
    bar width=18pt,
    ymin=0, ymax=18,
    symbolic x coords={[0;2),[2;4),[4;6),[6;8),[8;10)},
    xtick=data,
    nodes near coords,
    ylabel={Số học sinh},
    xlabel={Điểm}
  ]
    \addplot[fill=indigo!55!white, draw=indigo!80!black] coordinates {
      ([0;2),2) ([2;4),5) ([4;6),11) ([6;8),12) ([8;10),6)
    };
  \end{axis}
\end{tikzpicture}`,
  },
];

let activeTikzCat: TikzCategory = 'all';
let insertFn: ((code: string) => void) | null = null;

export function setTikzInsertHandler(fn: (code: string) => void): void {
  insertFn = fn;
}

export function openTikzModal(): void {
  document.getElementById('tikz-modal')?.classList.remove('hidden');
  renderTikzGallery();
}

export function closeTikzModal(): void {
  document.getElementById('tikz-modal')?.classList.add('hidden');
}

export function filterTikzCategory(cat: TikzCategory): void {
  activeTikzCat = cat;
  (['all', '3d', 'calculus', 'plane', 'stats'] as TikzCategory[]).forEach((c) => {
    const btn = document.getElementById(`tikz-cat-${c}`);
    if (!btn) return;
    btn.className =
      c === cat
        ? 'px-3 py-1 rounded-lg text-xs font-semibold bg-indigo-600 text-white'
        : 'px-3 py-1 rounded-lg text-xs font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200';
  });
  renderTikzGallery();
}

export function renderTikzGallery(): void {
  const grid = document.getElementById('tikz-gallery-grid');
  if (!grid) return;
  const search = (document.getElementById('tikz-search-input') as HTMLInputElement | null)?.value
    .trim()
    .toLowerCase() || '';

  const list = TIKZ_SNIPPETS.filter((s) => {
    if (activeTikzCat !== 'all' && s.cat !== activeTikzCat) return false;
    if (search && !`${s.title} ${s.desc} ${s.catLabel} ${s.packages || ''}`.toLowerCase().includes(search)) {
      return false;
    }
    return true;
  });

  if (!list.length) {
    grid.innerHTML =
      '<div class="col-span-full py-10 text-center text-xs text-slate-400">Không tìm thấy mẫu phù hợp.</div>';
    return;
  }

  grid.innerHTML = list
    .map(
      (s) => `
      <div class="border border-slate-200 rounded-xl p-3 bg-white hover:border-indigo-300 shadow-xs flex flex-col gap-2">
        <div class="flex items-start justify-between gap-2">
          <div>
            <span class="inline-block px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-semibold mb-1">${escapeHtml(s.catLabel)}${s.packages ? ' • ' + escapeHtml(s.packages) : ''}</span>
            <h4 class="font-bold text-xs text-slate-800 leading-snug">${escapeHtml(s.title)}</h4>
          </div>
        </div>
        <p class="text-[11px] text-slate-500 leading-snug">${escapeHtml(s.desc)}</p>
        <pre class="text-[10.5px] mono bg-slate-900 text-slate-100 rounded-lg p-2 max-h-36 overflow-auto whitespace-pre">${escapeHtml(s.code)}</pre>
        <div class="flex gap-1.5 mt-auto pt-1">
          <button type="button" onclick="insertTikzSnippetById('${s.id}')" class="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold py-1.5 rounded-lg">＋ Chèn vào Soạn thảo</button>
          <button type="button" onclick="copyTikzSnippetById('${s.id}')" class="bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-medium px-2.5 py-1.5 rounded-lg">Copy</button>
        </div>
      </div>`
    )
    .join('');
}

export function insertTikzSnippetById(id: string): void {
  const item = TIKZ_SNIPPETS.find((s) => s.id === id);
  if (!item) return;
  insertFn?.(item.code + '\n');
  closeTikzModal();
  showCompactStatus(`✓ Đã chèn mẫu: ${item.title}`);
}

export async function copyTikzSnippetById(id: string): Promise<void> {
  const item = TIKZ_SNIPPETS.find((s) => s.id === id);
  if (!item) return;
  try {
    await navigator.clipboard.writeText(item.code);
    showCompactStatus('✓ Đã copy mã TikZ');
  } catch {
    showCompactStatus('Không thể copy tự động — hãy bấm "Chèn vào Soạn thảo"', true);
  }
}
