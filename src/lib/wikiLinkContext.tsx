import React, { createContext, useContext } from 'react';

export interface WikiLinkSuggestion {
  target: string;
  label: string;
  subtitle?: string;
  kind: 'note' | 'project' | 'doc' | 'file';
}

export interface WikiLinkResolution {
  exists: boolean;
  kind: 'note' | 'project' | 'doc' | 'file';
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
      embed?: boolean;
    }
  | {
      kind: 'extlink';
      raw: string;
      label: string;
      href: string;
    }
  | {
      kind: 'tag';
      raw: string;
      tag: string;
    };

export function splitInlineWikilinks(text: string): InlineTextSegment[] {
  const tokenRegex =
    /(!?)\[\[([^\[\]\n]+)\]\]|\[([^\]\n]+)\]\(([^)\s\n]+)\)|(?:^|(?<=[\s(]))#([A-Za-z][A-Za-z0-9_/-]*)/g;
  const segments: InlineTextSegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ kind: 'text', value: text.slice(lastIndex, match.index) });
    }
    if (match[2] !== undefined) {
      const inner = match[2].trim();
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
            embed: match[1] === '!',
          });
        } else {
          segments.push({ kind: 'text', value: match[0] });
        }
      } else {
        segments.push({ kind: 'text', value: match[0] });
      }
    } else if (match[3] !== undefined && match[4] !== undefined) {
      const label = match[3].trim();
      const rawHref = match[4].trim();
      if (/^(https?:\/\/|mailto:)/i.test(rawHref)) {
        segments.push({
          kind: 'extlink',
          raw: match[0],
          label: label || rawHref,
          href: rawHref,
        });
      } else {
        let decoded = rawHref;
        try {
          decoded = decodeURIComponent(rawHref);
        } catch {
          // keep rawHref if malformed percent-encoding
        }
        const [rawTarget, heading] = decoded.split('#').map((s) => s.trim());
        const target = rawTarget.replace(/\.md$/i, '').trim();
        if (target) {
          segments.push({
            kind: 'wikilink',
            raw: match[0],
            target,
            heading: heading || undefined,
            alias: label || undefined,
          });
        } else {
          segments.push({ kind: 'text', value: match[0] });
        }
      }
    } else if (match[5] !== undefined) {
      segments.push({
        kind: 'tag',
        raw: match[0],
        tag: match[5],
      });
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    segments.push({ kind: 'text', value: text.slice(lastIndex) });
  }

  return segments;
}
