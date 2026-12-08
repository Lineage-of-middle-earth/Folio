import React, { createContext, useContext } from 'react';

export interface WikiLinkSuggestion {
  target: string;
  label: string;
  subtitle?: string;
  kind: 'note' | 'project';
}

export interface WikiLinkResolution {
  exists: boolean;
  kind: 'note' | 'project';
  label: string;
  href?: string;
}

export interface WikiLinkContextValue {
  suggestions: WikiLinkSuggestion[];
  resolveTarget: (target: string) => WikiLinkResolution;
  openTarget: (target: string, newTab?: boolean) => void;
}

const WikiLinkContext = createContext<WikiLinkContextValue | null>(null);

export const WikiLinkProvider: React.FC<{
  value: WikiLinkContextValue;
  children: React.ReactNode;
}> = ({ value, children }) => (
  <WikiLinkContext.Provider value={value}>{children}</WikiLinkContext.Provider>
);

export function useWikiLinks(): WikiLinkContextValue | null {
  return useContext(WikiLinkContext);
}

export type InlineTextSegment =
  | { kind: 'text'; value: string }
  | {
      kind: 'wikilink';
      raw: string;
      target: string;
      heading?: string;
      alias?: string;
    };

export function splitInlineWikilinks(text: string): InlineTextSegment[] {
  const regex = /\[\[([^\[\]\n]+)\]\]/g;
  const segments: InlineTextSegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ kind: 'text', value: text.slice(lastIndex, match.index) });
    }
    const inner = match[1].trim();
    if (inner) {
      const [targetAndHeading, alias] = inner.split('|').map((s) => s.trim());
      const [rawTarget, heading] = targetAndHeading.split('#').map((s) => s.trim());
      const target = rawTarget.replace(/\.md$/i, '').trim();
      if (target) {
        segments.push({
          kind: 'wikilink',
          raw: match[0],
          target,
          heading: heading || undefined,
          alias: alias || undefined,
        });
      } else {
        segments.push({ kind: 'text', value: match[0] });
      }
    } else {
      segments.push({ kind: 'text', value: match[0] });
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    segments.push({ kind: 'text', value: text.slice(lastIndex) });
  }

  return segments;
}
