export type QuestionType = 'ABCD' | 'TF' | 'TLN' | 'OTHER';
export type AiStatus = 'idle' | 'loading' | 'ok' | 'fix' | 'error';
export type QuestionLevel = '' | 'N' | 'H' | 'V' | 'C';
export type AppTab = 'editor' | 'bank' | 'matrix' | 'templates' | 'ai';
export type BankSubTab = 'bank' | 'ai' | 'migrate';
export type PreviewMode = 'live' | 'pdf';

export interface DuplicateMatch {
  score: number;
  targetScope: 'staging' | 'bank';
  targetIndex: number;
  targetId: string;
  targetSource: string;
  targetLabel: string;
  targetTex: string;
  preview: string;
}

export interface QuestionItem {
  uid: string;
  source: string;
  tex: string;
  id: string;
  chapter: string;
  lesson: string;
  level: string;
  type: QuestionType;
  aiStatus: AiStatus;
  aiSuggestedId: string;
  aiReason: string;
  dupInfo?: DuplicateMatch;
}

export interface MatrixRow {
  label: string;
  prefix: string;
  type: '' | Exclude<QuestionType, 'OTHER'>;
  level: QuestionLevel;
  count: number;
}

export interface GeneratedExamItem {
  uid: string;
  id: string;
  type: QuestionType;
  tex: string;
  answer: string;
}

export interface GeneratedExam {
  code: string;
  items: GeneratedExamItem[];
}

export interface ProjectFile {
  path: string;
  content: string;
  isMain: boolean;
  isBinary: boolean;
}

export interface TemplateFile {
  path: string;
  isMain: boolean;
  content: string;
}

export interface TemplateItem {
  id: string;
  cat: 'exam' | 'book' | 'worksheet';
  catLabel: string;
  badgeColor: string;
  title: string;
  desc: string;
  files: TemplateFile[];
}

export interface LatexCommand {
  cmd: string;
  insert: string;
  desc: string;
}

export interface Id6Info {
  full: string;
  grade: string;
  subj: string;
  chapter: string;
  lesson: string;
  level: string;
}

export interface DriveSession {
  accessToken: string;
  expiresAt: number;
  email: string;
  fileId: string;
  lastModifiedTime: string;
}

export interface CloudPayload {
  app: 'DangMath';
  version: number;
  deviceId: string;
  owner: string;
  updatedAt: string;
  bank: QuestionItem[];
  staging: QuestionItem[];
  matrixRows: MatrixRow[];
  projectFiles: ProjectFile[];
  activeFilePath: string;
  openTabs: string[];
}
