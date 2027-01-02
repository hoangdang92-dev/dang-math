import type { Id6Info, QuestionItem, QuestionType } from '../types';

let id6CatalogCache: Record<string, string> | null = null;
let id6ChaptersCache: Record<string, string> | null = null;
let loadCatalogPromise: Promise<void> | null = null;

/**
 * Lazy-load the 108 KB ID6 catalog & chapters JSON so initial page boot stays lightweight.
 */
export async function ensureId6CatalogLoaded(): Promise<void> {
  if (id6CatalogCache && id6ChaptersCache) return;
  if (loadCatalogPromise) return loadCatalogPromise;

  loadCatalogPromise = (async () => {
    const [catMod, chapMod] = await Promise.all([
      import('../data/id6_catalog.json'),
      import('../data/id6_chapters.json'),
    ]);
    id6CatalogCache = (catMod.default || catMod) as Record<string, string>;
    id6ChaptersCache = (chapMod.default || chapMod) as Record<string, string>;
  })();

  return loadCatalogPromise;
}

export function isId6CatalogLoaded(): boolean {
  return id6CatalogCache !== null;
}

export function detectType(tex: string): QuestionType {
  if (/\\choiceTF\b/.test(tex)) return 'TF';
  if (/\\shortans\b/.test(tex)) return 'TLN';
  if (/\\choice\b/.test(tex)) return 'ABCD';
  return 'OTHER';
}

export function toId6Pattern(id: string): string {
  if (!id || id === 'CHUA_GAN_ID') return '';
  const clean = String(id).replace(/\s+/g, '').toUpperCase();
  const m = clean.match(/^([0126789][CDHKVTL][0-9A-Z])[NHVC?]([0-9A-Z]-\d{1,2})$/);
  if (!m) return '';
  return m[1] + '?' + m[2];
}

export function lookupId6Desc(id: string): string {
  const pat = toId6Pattern(id);
  if (!pat || !id6CatalogCache) return '';
  return id6CatalogCache[pat] || '';
}

export async function buildSmartCatalogForQuestion(gradeHint: string, item: QuestionItem): Promise<string> {
  await ensureId6CatalogLoaded();
  const catalog = id6CatalogCache || {};
  const chapters = id6ChaptersCache || {};
  const entries = Object.entries(catalog);

  const effectiveGrade =
    gradeHint && gradeHint !== 'auto'
      ? gradeHint
      : item.id && item.id !== 'CHUA_GAN_ID' && /[0126789]/.test(item.id[0])
        ? item.id[0]
        : '';

  if (effectiveGrade && /[0126789]/.test(effectiveGrade)) {
    const gradeEntries = entries.filter(([k]) => k[0] === effectiveGrade);
    if (gradeEntries.length) {
      return gradeEntries.map(([k, v]) => `${k}: ${v}`).join('\n');
    }
  }

  const cleanQ = String(item.tex || '')
    .toLowerCase()
    .replace(/\\[a-z]+/g, ' ')
    .replace(
      /[^a-zàáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ0-9\s]/g,
      ' '
    );
  const qWords = new Set(cleanQ.split(/\s+/).filter((w) => w.length >= 2));

  const scored = entries
    .map(([k, v]) => {
      const ch = chapters[k.slice(0, 3)] || '';
      const txt = (ch + ' ' + v).toLowerCase();
      let score = 0;
      for (const w of qWords) {
        if (txt.includes(w)) score += w.length >= 4 ? 3 : 1;
      }
      return { k, v, score };
    })
    .sort((a, b) => b.score - a.score);

  return scored
    .slice(0, 80)
    .map((x) => `${x.k}: ${x.v}`)
    .join('\n');
}

export function parseId6(block: string): Id6Info {
  const m = block.match(
    /(?:%\s*(?:ID\s*:\s*)?)?\[?\s*([0126789][CDHKVTL][0-9A-Z][NHVC][0-9A-Z]\s*-\s*\d{1,2})\s*\]?/i
  );
  if (!m) {
    return {
      full: 'CHUA_GAN_ID',
      grade: '-',
      subj: '-',
      chapter: 'Chưa gắn ID',
      lesson: 'Chưa gắn ID',
      level: '',
    };
  }
  const id = m[1].replace(/\s+/g, '').toUpperCase();
  return {
    full: id,
    grade: id[0],
    subj: id[1],
    chapter: id.slice(0, 3),
    lesson: id.slice(0, 3) + '?' + id[4],
    level: id[3],
  };
}

export function parseTexQuestions(rawText: string, sourceName: string): QuestionItem[] {
  const clean = rawText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const regex = /((?:^[ \t]*%[^\n]*\n)*^[ \t]*\\begin\{(ex|bt|vd|cau)\}[\s\S]*?\\end\{\2\})/gim;
  const items: QuestionItem[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(clean)) !== null) {
    const block = match[1].trim();
    const idInfo = parseId6(block);
    items.push({
      uid: 'q_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-3),
      source: sourceName,
      tex: block,
      id: idInfo.full,
      chapter: idInfo.chapter,
      lesson: idInfo.lesson,
      level: idInfo.level,
      type: detectType(block),
      aiStatus: 'idle',
      aiSuggestedId: '',
      aiReason: '',
    });
  }
  return items;
}

export function patchIdInTex(tex: string, oldId: string, newId: string): string {
  if (!newId) return tex;
  if (oldId && oldId !== 'CHUA_GAN_ID' && tex.includes(oldId)) {
    return tex.replace(oldId, newId);
  }
  return `%[${newId}]\n` + tex;
}
