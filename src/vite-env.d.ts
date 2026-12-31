/// <reference types="vite/client" />

declare module 'katex/dist/contrib/auto-render.mjs' {
  export interface AutoRenderOptions {
    delimiters?: Array<{ left: string; right: string; display: boolean }>;
    throwOnError?: boolean;
    errorColor?: string;
    ignoredTags?: string[];
  }
  export default function renderMathInElement(element: HTMLElement, options?: AutoRenderOptions): void;
}
