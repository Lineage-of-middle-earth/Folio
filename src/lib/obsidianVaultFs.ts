import { ObsidianNoteRecord, ObsidianVaultNode } from '../types/workspace';
import { buildNoteRecordFromMarkdown } from './obsidianMarkdown';

// ============================================================================
// BROWSER FILE SYSTEM ACCESS API TYPES
// ============================================================================

export interface FSHandlePermissionDescriptor {
  mode?: 'read' | 'readwrite';
}

export interface FSFileWritableStream {
  write: (data: string | Blob | ArrayBuffer) => Promise<void>;
  close: () => Promise<void>;
}

export interface FSFileHandle {
  kind: 'file';
  name: string;
  getFile: () => Promise<File>;
  createWritable: () => Promise<FSFileWritableStream>;
  queryPermission?: (desc?: FSHandlePermissionDescriptor) => Promise<PermissionState>;
  requestPermission?: (desc?: FSHandlePermissionDescriptor) => Promise<PermissionState>;
}

export interface FSDirectoryHandle {
  kind: 'directory';
  name: string;
  values: () => AsyncIterable<FSFileHandle | FSDirectoryHandle>;
  getFileHandle: (
    name: string,
    options?: { create?: boolean }
  ) => Promise<FSFileHandle>;
  getDirectoryHandle: (
    name: string,
    options?: { create?: boolean }
  ) => Promise<FSDirectoryHandle>;
  removeEntry: (name: string, options?: { recursive?: boolean }) => Promise<void>;
  queryPermission?: (desc?: FSHandlePermissionDescriptor) => Promise<PermissionState>;
  requestPermission?: (desc?: FSHandlePermissionDescriptor) => Promise<PermissionState>;
}

interface WindowWithFS extends Window {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: 'read' | 'readwrite';
    startIn?: 'desktop' | 'documents' | 'downloads' | 'music' | 'pictures' | 'videos';
  }) => Promise<FSDirectoryHandle>;
}

// ============================================================================
// IGNORED SYSTEM DIRECTORIES & ENVIRONMENT DETECTION
// ============================================================================

const IGNORED_DIRS = new Set([
  '.obsidian',
  '.git',
  '.trash',
  '.svn',
  'node_modules',
  '.DS_Store',
]);

export function getFileSystemCapabilities(): {
  hasDirectoryPicker: boolean;
  inIframe: boolean;
  canUseLiveFS: boolean;
} {
  const hasDirectoryPicker =
    typeof window !== 'undefined' &&
    typeof (window as WindowWithFS).showDirectoryPicker === 'function';
  let inIframe = false;
  try {
    inIframe = typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    inIframe = true;
  }
  return {
    hasDirectoryPicker,
    inIframe,
    canUseLiveFS: hasDirectoryPicker && !inIframe,
  };
}

// ============================================================================
// INDEXEDDB PERSISTENCE FOR DIRECTORY HANDLE
// ============================================================================

const IDB_NAME = 'folio_obsidian_vault_db';
const IDB_STORE = 'handles';
const IDB_ROOT_KEY = 'vault_root_handle';

function openHandleDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveVaultHandleToIDB(
  handle: FSDirectoryHandle
): Promise<void> {
  try {
    const db = await openHandleDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(handle, IDB_ROOT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore IndexedDB quota / private mode errors
  }
}

export async function loadVaultHandleFromIDB(): Promise<FSDirectoryHandle | null> {
  try {
    const db = await openHandleDb();
    const result = await new Promise<FSDirectoryHandle | null>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_ROOT_KEY);
      req.onsuccess = () => resolve((req.result as FSDirectoryHandle) || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return result;
  } catch {
    return null;
  }
}

export async function clearVaultHandleFromIDB(): Promise<void> {
  try {
    const db = await openHandleDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(IDB_ROOT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore cleanup errors
  }
}

// ============================================================================
// PERMISSION & DIRECTORY PICKING
// ============================================================================

export async function queryVaultPermission(
  handle: FSDirectoryHandle
): Promise<PermissionState> {
  if (!handle.queryPermission) return 'granted';
  try {
    return await handle.queryPermission({ mode: 'readwrite' });
  } catch {
    return 'prompt';
  }
}

export async function requestVaultPermission(
  handle: FSDirectoryHandle
): Promise<boolean> {
  if (!handle.requestPermission) return true;
  try {
    const state = await handle.requestPermission({ mode: 'readwrite' });
    return state === 'granted';
  } catch {
    return false;
  }
}

export async function pickLocalObsidianVault(): Promise<FSDirectoryHandle> {
  const win = window as WindowWithFS;
  if (!win.showDirectoryPicker) {
    throw new Error(
      'Your browser does not support direct local folder access. Use Open Folder (Import Mode) or open Folio in Chrome or Edge.'
    );
  }
  return win.showDirectoryPicker({
    id: 'folio-obsidian-vault',
    mode: 'readwrite',
  });
}

// ============================================================================
// RECURSIVE VAULT SCANNING & FILE OPERATIONS
// ============================================================================

function sortVaultNodes(nodes: ObsidianVaultNode[]): ObsidianVaultNode[] {
  return [...nodes].sort((a, b) => {
    if (a.kind !== b.kind) {
      return a.kind === 'folder' ? -1 : 1;
    }
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });
}

export interface ScannedVaultResult {
  tree: ObsidianVaultNode[];
  fileHandles: Record<string, FSFileHandle>;
  dirHandles: Record<string, FSDirectoryHandle>;
  notePaths: string[];
}

export async function scanVaultDirectoryHandle(
  rootHandle: FSDirectoryHandle
): Promise<ScannedVaultResult> {
  const fileHandles: Record<string, FSFileHandle> = {};
  const dirHandles: Record<string, FSDirectoryHandle> = { '': rootHandle };
  const notePaths: string[] = [];

  async function walk(
    dirHandle: FSDirectoryHandle,
    prefix: string
  ): Promise<ObsidianVaultNode[]> {
    const nodes: ObsidianVaultNode[] = [];

    for await (const entry of dirHandle.values()) {
      if (entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name)) {
        continue;
      }
      const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;

      if (entry.kind === 'directory') {
        dirHandles[relPath] = entry;
        const children = await walk(entry, relPath);
        nodes.push({
          path: relPath,
          name: entry.name,
          kind: 'folder',
          children,
        });
      } else if (
        entry.kind === 'file' &&
        entry.name.toLowerCase().endsWith('.md')
      ) {
        fileHandles[relPath] = entry;
        notePaths.push(relPath);
        let lastModified = Date.now();
        let size = 0;
        try {
          const f = await entry.getFile();
          lastModified = f.lastModified;
          size = f.size;
        } catch {
          // Fallback to current timestamp if metadata unavailable
        }
        nodes.push({
          path: relPath,
          name: entry.name,
          kind: 'file',
          lastModified,
          size,
        });
      }
    }

    return sortVaultNodes(nodes);
  }

  const tree = await walk(rootHandle, '');
  notePaths.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));

  return { tree, fileHandles, dirHandles, notePaths };
}

export async function readMarkdownFromHandle(
  fileHandle: FSFileHandle
): Promise<{ content: string; lastModified: number; size: number }> {
  const file = await fileHandle.getFile();
  const content = await file.text();
  return {
    content,
    lastModified: file.lastModified,
    size: file.size,
  };
}

export async function writeMarkdownToHandle(
  fileHandle: FSFileHandle,
  content: string
): Promise<number> {
  const writable = await fileHandle.createWritable();
  await writable.write(content);
  await writable.close();
  try {
    const updated = await fileHandle.getFile();
    return updated.lastModified;
  } catch {
    return Date.now();
  }
}

async function resolveDirectoryByPath(
  rootHandle: FSDirectoryHandle,
  folderPath: string,
  createMissing = false
): Promise<FSDirectoryHandle> {
  if (!folderPath.trim()) return rootHandle;
  const parts = folderPath.split('/').filter(Boolean);
  let current = rootHandle;
  for (const part of parts) {
    current = await current.getDirectoryHandle(part, { create: createMissing });
  }
  return current;
}

export function sanitizeFileName(rawName: string): string {
  return rawName
    .trim()
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\.md$/i, '')
    .trim();
}

export async function createNoteOnDisk(
  rootHandle: FSDirectoryHandle,
  folderPath: string,
  rawNoteName: string,
  initialContent = ''
): Promise<{ path: string; fileHandle: FSFileHandle; lastModified: number }> {
  const cleanBase = sanitizeFileName(rawNoteName) || 'Untitled';
  const fileName = `${cleanBase}.md`;
  const targetDir = await resolveDirectoryByPath(rootHandle, folderPath, true);
  const fileHandle = await targetDir.getFileHandle(fileName, { create: true });
  const lastModified = await writeMarkdownToHandle(fileHandle, initialContent);
  const relPath = folderPath ? `${folderPath}/${fileName}` : fileName;
  return { path: relPath, fileHandle, lastModified };
}

export async function createFolderOnDisk(
  rootHandle: FSDirectoryHandle,
  parentFolderPath: string,
  rawFolderName: string
): Promise<{ path: string; dirHandle: FSDirectoryHandle }> {
  const cleanName = sanitizeFileName(rawFolderName) || 'New Folder';
  const parentDir = await resolveDirectoryByPath(rootHandle, parentFolderPath, true);
  const dirHandle = await parentDir.getDirectoryHandle(cleanName, { create: true });
  const relPath = parentFolderPath ? `${parentFolderPath}/${cleanName}` : cleanName;
  return { path: relPath, dirHandle };
}

export async function renameNoteOnDisk(
  rootHandle: FSDirectoryHandle,
  oldPath: string,
  newBaseName: string,
  content: string
): Promise<{ newPath: string; fileHandle: FSFileHandle; lastModified: number }> {
  const cleanBase = sanitizeFileName(newBaseName);
  if (!cleanBase) {
    throw new Error('Note name cannot be empty.');
  }
  const slashIdx = oldPath.lastIndexOf('/');
  const folderPath = slashIdx === -1 ? '' : oldPath.slice(0, slashIdx);
  const oldFileName = slashIdx === -1 ? oldPath : oldPath.slice(slashIdx + 1);
  const newFileName = `${cleanBase}.md`;
  const newPath = folderPath ? `${folderPath}/${newFileName}` : newFileName;

  if (newPath === oldPath) {
    const dir = await resolveDirectoryByPath(rootHandle, folderPath, false);
    const handle = await dir.getFileHandle(oldFileName, { create: false });
    const lastModified = await writeMarkdownToHandle(handle, content);
    return { newPath, fileHandle: handle, lastModified };
  }

  const dir = await resolveDirectoryByPath(rootHandle, folderPath, false);
  const newHandle = await dir.getFileHandle(newFileName, { create: true });
  const lastModified = await writeMarkdownToHandle(newHandle, content);
  await dir.removeEntry(oldFileName);
  return { newPath, fileHandle: newHandle, lastModified };
}

export async function deleteNoteOnDisk(
  rootHandle: FSDirectoryHandle,
  notePath: string
): Promise<void> {
  const slashIdx = notePath.lastIndexOf('/');
  const folderPath = slashIdx === -1 ? '' : notePath.slice(0, slashIdx);
  const fileName = slashIdx === -1 ? notePath : notePath.slice(slashIdx + 1);
  const dir = await resolveDirectoryByPath(rootHandle, folderPath, false);
  await dir.removeEntry(fileName);
}

// ============================================================================
// FALLBACK FOLDER IMPORT (<input webkitdirectory>) & .MD DOWNLOAD
// ============================================================================

export function buildVaultTreeFromPaths(
  notePaths: string[],
  folderPaths: string[] = [],
  lastModifiedByPath: Record<string, number> = {}
): ObsidianVaultNode[] {
  const rootChildren: ObsidianVaultNode[] = [];
  const folderMap = new Map<string, ObsidianVaultNode>();

  const ensureFolder = (folderPath: string): ObsidianVaultNode | null => {
    if (!folderPath) return null;
    if (folderMap.has(folderPath)) return folderMap.get(folderPath)!;

    const parts = folderPath.split('/');
    let running = '';
    let parentList = rootChildren;
    let currentFolder: ObsidianVaultNode | null = null;

    for (const part of parts) {
      running = running ? `${running}/${part}` : part;
      let existing = folderMap.get(running);
      if (!existing) {
        existing = {
          path: running,
          name: part,
          kind: 'folder',
          children: [],
        };
        folderMap.set(running, existing);
        parentList.push(existing);
      }
      parentList = existing.children!;
      currentFolder = existing;
    }

    return currentFolder;
  };

  folderPaths.forEach((fp) => {
    if (fp) ensureFolder(fp);
  });

  notePaths.forEach((relPath) => {
    const slashIdx = relPath.lastIndexOf('/');
    const folderPath = slashIdx === -1 ? '' : relPath.slice(0, slashIdx);
    const fileName = slashIdx === -1 ? relPath : relPath.slice(slashIdx + 1);
    const node: ObsidianVaultNode = {
      path: relPath,
      name: fileName,
      kind: 'file',
      lastModified: lastModifiedByPath[relPath] || Date.now(),
    };
    const parent = ensureFolder(folderPath);
    if (parent && parent.children) {
      parent.children.push(node);
    } else {
      rootChildren.push(node);
    }
  });

  const sortRec = (nodes: ObsidianVaultNode[]): ObsidianVaultNode[] =>
    sortVaultNodes(nodes).map((n) =>
      n.kind === 'folder' && n.children
        ? { ...n, children: sortRec(n.children) }
        : n
    );

  return sortRec(rootChildren);
}

export async function importObsidianVaultFromFileList(
  fileList: FileList
): Promise<{
  vaultName: string;
  tree: ObsidianVaultNode[];
  notesByPath: Record<string, ObsidianNoteRecord>;
  notePaths: string[];
}> {
  const files = Array.from(fileList);
  let vaultName = 'Obsidian Vault';
  const notesByPath: Record<string, ObsidianNoteRecord> = {};
  const lastModifiedByPath: Record<string, number> = {};
  const notePaths: string[] = [];

  for (const file of files) {
    const rawRel =
      (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
      file.name;
    const segments = rawRel.split('/').filter(Boolean);
    if (segments.length > 1 && vaultName === 'Obsidian Vault') {
      vaultName = segments[0];
    }

    // Strip the top-level vault folder name from relative path
    const innerSegments = segments.length > 1 ? segments.slice(1) : segments;
    if (
      innerSegments.some(
        (seg) => seg.startsWith('.') || IGNORED_DIRS.has(seg)
      )
    ) {
      continue;
    }

    const relPath = innerSegments.join('/');
    if (!relPath.toLowerCase().endsWith('.md')) continue;

    const text = await file.text();
    notesByPath[relPath] = buildNoteRecordFromMarkdown(
      relPath,
      text,
      file.lastModified
    );
    lastModifiedByPath[relPath] = file.lastModified;
    notePaths.push(relPath);
  }

  notePaths.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  const tree = buildVaultTreeFromPaths(notePaths, [], lastModifiedByPath);

  return { vaultName, tree, notesByPath, notePaths };
}

export function downloadMarkdownFile(filename: string, content: string): void {
  const cleanName = filename.toLowerCase().endsWith('.md')
    ? filename
    : `${filename}.md`;
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = cleanName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
