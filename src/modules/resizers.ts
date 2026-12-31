export function initResizers(): void {
  const root = document.getElementById('editor-split-root');
  const paneFiles = document.getElementById('pane-files');
  const panePdf = document.getElementById('pane-pdf');
  const r1 = document.getElementById('resizer-1');
  const r2 = document.getElementById('resizer-2');
  if (!root || !paneFiles || !panePdf || !r1 || !r2) return;

  function makeDraggable(
    handle: HTMLElement,
    onMove: (e: MouseEvent, startX: number, startW: number, totalW: number) => void,
    getStartW: () => number
  ): void {
    handle.addEventListener('mousedown', (e: MouseEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startW = getStartW();
      const totalW = root!.getBoundingClientRect().width;
      handle.classList.add('dragging');
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const ifr = document.getElementById('editor-pdf-iframe');
      if (ifr) ifr.style.pointerEvents = 'none';

      const moveHandler = (ev: MouseEvent) => onMove(ev, startX, startW, totalW);
      const upHandler = () => {
        handle.classList.remove('dragging');
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        if (ifr) ifr.style.pointerEvents = '';
        window.removeEventListener('mousemove', moveHandler);
        window.removeEventListener('mouseup', upHandler);
      };
      window.addEventListener('mousemove', moveHandler);
      window.addEventListener('mouseup', upHandler);
    });
  }

  makeDraggable(
    r1,
    (ev, startX, startW, totalW) => {
      const nextW = Math.max(130, Math.min(totalW * 0.35, startW + (ev.clientX - startX)));
      paneFiles.style.width = `${nextW}px`;
    },
    () => paneFiles.getBoundingClientRect().width
  );

  makeDraggable(
    r2,
    (ev, startX, startW, totalW) => {
      const nextW = Math.max(220, Math.min(totalW * 0.65, startW - (ev.clientX - startX)));
      panePdf.style.width = `${nextW}px`;
    },
    () => panePdf.getBoundingClientRect().width
  );
}
