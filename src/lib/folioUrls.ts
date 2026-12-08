import type React from 'react';

export function buildFolioHref(params: Record<string, string>): string {
  const base = typeof window !== 'undefined' ? window.location.pathname : '/';
  const qs = new URLSearchParams(params).toString();
  return `${base}${qs ? `?${qs}` : ''}`;
}

export function shouldHandleSpaClick(e: React.MouseEvent): boolean {
  return !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0;
}
