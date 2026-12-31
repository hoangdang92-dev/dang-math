/**
 * Escape text safely for HTML element content.
 */
export function escapeHtml(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Escape text safely for HTML attributes and inline JS string contexts.
 */
export function escapeAttr(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Escape text for safe embedding inside single-quoted JS string inside an HTML attribute.
 */
export function escapeJsAttr(s: unknown): string {
  const jsEscaped = String(s ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n');
  return escapeAttr(jsEscaped);
}

/**
 * Trigger file download and revoke the temporary object URL afterward to avoid memory leaks.
 */
export function downloadTex(filename: string, content: string): void {
  const safeName = filename.split('/').pop() || 'file.tex';
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Convert a File into a base64 payload (without the data URI prefix).
 */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      resolve(result.split(',')[1] || '');
    };
    reader.onerror = () => reject(reader.error || new Error('Không thể đọc file.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Wildcard ID6 matching (supports ? for level or any single character).
 */
export function matchesIdPattern(id: string, pattern: string): boolean {
  const p = String(pattern || '').trim().toUpperCase();
  if (!p) return true;
  const escaped = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\?/g, '.');
  return new RegExp('^' + escaped).test(String(id || '').toUpperCase());
}

/**
 * Helper to fetch and cache local ex_test.sty content.
 */
let cachedExTestSty: string | null = null;
export async function getExTestSty(): Promise<string> {
  if (cachedExTestSty) return cachedExTestSty;
  const res = await fetch('./ex_test.sty');
  if (!res.ok) {
    throw new Error('Không tìm thấy file ex_test.sty đi kèm trong thư mục dự án.');
  }
  cachedExTestSty = await res.text();
  return cachedExTestSty;
}
