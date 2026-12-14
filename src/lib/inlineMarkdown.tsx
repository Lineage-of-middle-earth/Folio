import React from 'react';

const INLINE_MD_TOKEN_RE =
  /(\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|==[^=\n]+==|`[^`\n]+`|\*[^*\s][^*\n]*\*)/g;

export function hasInlineMarkdownFormatting(text: string): boolean {
  return /\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|==[^=\n]+==|`[^`\n]+`|\*[^*\s][^*\n]*\*/.test(
    text
  );
}

export function renderInlineMarkdownText(text: string): React.ReactNode {
  if (!text) return null;
  const parts = text.split(INLINE_MD_TOKEN_RE);
  if (parts.length === 1) return text;

  return parts.map((part, idx) => {
    if (!part) return null;
    if (
      (part.startsWith('**') && part.endsWith('**') && part.length > 4) ||
      (part.startsWith('__') && part.endsWith('__') && part.length > 4)
    ) {
      return (
        <strong key={idx} className="font-semibold text-neutral-900 dark:text-neutral-50">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('~~') && part.endsWith('~~') && part.length > 4) {
      return (
        <del key={idx} className="opacity-70">
          {part.slice(2, -2)}
        </del>
      );
    }
    if (part.startsWith('==') && part.endsWith('==') && part.length > 4) {
      return (
        <mark
          key={idx}
          className="rounded bg-amber-200/70 px-1 text-neutral-900 dark:bg-amber-500/30 dark:text-amber-100"
        >
          {part.slice(2, -2)}
        </mark>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[0.88em] text-neutral-800 dark:bg-neutral-800 dark:text-neutral-200"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={idx} className="italic">
          {part.slice(1, -1)}
        </em>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}
