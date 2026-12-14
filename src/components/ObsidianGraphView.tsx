import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Database,
  FilePlus2,
  FileText,
  Focus,
  Globe,
  Hash,
  Maximize2,
  Network,
  Pause,
  Play,
  RotateCcw,
  Search,
  SlidersHorizontal,
  SquarePlus,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { ObsidianVaultController } from '../hooks/useObsidianVault';
import { getParentFolderPath } from '../lib/obsidianMarkdown';
import { TaskTagColorKey } from '../lib/tagColors';

interface ObsidianGraphViewProps {
  vault: ObsidianVaultController;
  customTagColors?: Record<string, TaskTagColorKey>;
  focusNotePath?: string | null;
  initialScope?: 'global' | 'local';
  onOpenNote: (path: string) => void;
  onOpenNoteInNewTab: (path: string) => void;
  onClose?: () => void;
}

type GraphNodeKind = 'note' | 'unresolved' | 'tag' | 'base';

interface GraphNode {
  id: string;
  kind: GraphNodeKind;
  label: string;
  path?: string;
  folder?: string;
  tags?: string[];
  degree: number;
  inDegree: number;
  outDegree: number;
  isFocus?: boolean;
}

interface GraphEdge {
  id: string;
  source: string;
  target: string;
  kind: 'link' | 'tag' | 'base';
}

interface SimPoint {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

const FOLDER_PALETTE = [
  '#3b82f6', // blue
  '#10b981', // emerald
  '#8b5cf6', // violet
  '#f59e0b', // amber
  '#ec4899', // pink
  '#06b6d4', // cyan
  '#f97316', // orange
  '#6366f1', // indigo
];

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export const ObsidianGraphView: React.FC<ObsidianGraphViewProps> = ({
  vault,
  focusNotePath = null,
  initialScope,
  onOpenNote,
  onOpenNoteInNewTab,
  onClose,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [scope, setScope] = useState<'global' | 'local'>(
    initialScope || (focusNotePath ? 'local' : 'global')
  );
  const [localTargetPath, setLocalTargetPath] = useState<string | null>(focusNotePath);
  const [localDepth, setLocalDepth] = useState<1 | 2>(1);
  const [searchQuery, setSearchQuery] = useState('');
  const [showTags, setShowTags] = useState(false);
  const [showUnresolved, setShowUnresolved] = useState(true);
  const [showOrphans, setShowOrphans] = useState(true);
  const [showBases, setShowBases] = useState(true);
  const [showArrows, setShowArrows] = useState(true);
  const [showLabels, setShowLabels] = useState<'auto' | 'all'>('auto');
  const [showControls, setShowControls] = useState(false);

  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(focusNotePath);
  const [physicsRunning, setPhysicsRunning] = useState(true);
  const [layoutSeed, setLayoutSeed] = useState(0);

  // Camera transform: pan (tx, ty) in SVG user space, zoom scale
  const [camera, setCamera] = useState({ x: 0, y: 0, zoom: 1 });
  const cameraRef = useRef(camera);
  cameraRef.current = camera;

  // Simulation positions stored in ref for 60fps updates, synced to React state
  const simRef = useRef<Map<string, SimPoint>>(new Map());
  const [, setTick] = useState(0);
  const dragStateRef = useRef<
    | { type: 'node'; id: string; startX: number; startY: number; moved: boolean }
    | { type: 'pan'; startClientX: number; startClientY: number; origX: number; origY: number }
    | null
  >(null);

  useEffect(() => {
    if (focusNotePath) {
      setLocalTargetPath(focusNotePath);
      setSelectedId(focusNotePath);
    }
  }, [focusNotePath]);

  // Build full graph from vault
  const fullGraph = useMemo(() => {
    const nodeMap = new Map<string, GraphNode>();
    const edgeList: GraphEdge[] = [];
    const edgeSeen = new Set<string>();

    const addEdge = (source: string, target: string, kind: GraphEdge['kind']) => {
      if (source === target) return;
      const key = `${source}->${target}:${kind}`;
      if (edgeSeen.has(key)) return;
      edgeSeen.add(key);
      edgeList.push({ id: key, source, target, kind });
    };

    for (const path of vault.notePaths) {
      const note = vault.notesByPath[path];
      const folder = getParentFolderPath(path) || 'Vault root';
      const title = note?.title || path.split('/').pop()?.replace(/\.md$/i, '') || path;
      nodeMap.set(path, {
        id: path,
        kind: 'note',
        label: title,
        path,
        folder,
        tags: note?.tags || [],
        degree: 0,
        inDegree: 0,
        outDegree: 0,
      });
    }

    if (showBases) {
      for (const basePath of vault.basePaths) {
        const base = vault.baseFilesByPath[basePath];
        nodeMap.set(basePath, {
          id: basePath,
          kind: 'base',
          label: base?.title || basePath.split('/').pop()?.replace(/\.base$/i, '') || basePath,
          path: basePath,
          folder: getParentFolderPath(basePath) || 'Vault root',
          degree: 0,
          inDegree: 0,
          outDegree: 0,
        });
      }
    }

    for (const path of vault.notePaths) {
      const note = vault.notesByPath[path];
      if (!note) continue;

      for (const link of note.outgoingLinks) {
        const resolved = vault.resolveWikilink(link.target);
        if (resolved && nodeMap.has(resolved)) {
          const targetNode = nodeMap.get(resolved)!;
          addEdge(path, resolved, targetNode.kind === 'base' ? 'base' : 'link');
        } else if (!resolved && showUnresolved) {
          const ghostId = `unresolved:${link.target.trim().toLowerCase()}`;
          if (!nodeMap.has(ghostId)) {
            nodeMap.set(ghostId, {
              id: ghostId,
              kind: 'unresolved',
              label: link.target.trim(),
              degree: 0,
              inDegree: 0,
              outDegree: 0,
            });
          }
          addEdge(path, ghostId, 'link');
        }
      }

      if (showTags) {
        for (const tag of note.tags) {
          const tagId = `tag:${tag.toLowerCase()}`;
          if (!nodeMap.has(tagId)) {
            nodeMap.set(tagId, {
              id: tagId,
              kind: 'tag',
              label: `#${tag}`,
              degree: 0,
              inDegree: 0,
              outDegree: 0,
            });
          }
          addEdge(path, tagId, 'tag');
        }
      }
    }

    // Compute degrees
    for (const edge of edgeList) {
      const s = nodeMap.get(edge.source);
      const t = nodeMap.get(edge.target);
      if (s) {
        s.degree += 1;
        s.outDegree += 1;
      }
      if (t) {
        t.degree += 1;
        t.inDegree += 1;
      }
    }

    return { nodeMap, edgeList };
  }, [
    showBases,
    showTags,
    showUnresolved,
    vault,
    vault.baseFilesByPath,
    vault.basePaths,
    vault.notePaths,
    vault.notesByPath,
  ]);

  // Apply scope (global vs local BFS) and orphan filter
  const { nodes, edges, neighborMap } = useMemo(() => {
    let allowedIds: Set<string>;

    if (scope === 'local' && localTargetPath && fullGraph.nodeMap.has(localTargetPath)) {
      allowedIds = new Set<string>([localTargetPath]);
      let frontier = new Set<string>([localTargetPath]);
      for (let hop = 0; hop < localDepth; hop++) {
        const nextFrontier = new Set<string>();
        for (const edge of fullGraph.edgeList) {
          if (frontier.has(edge.source) && !allowedIds.has(edge.target)) {
            allowedIds.add(edge.target);
            nextFrontier.add(edge.target);
          }
          if (frontier.has(edge.target) && !allowedIds.has(edge.source)) {
            allowedIds.add(edge.source);
            nextFrontier.add(edge.source);
          }
        }
        frontier = nextFrontier;
      }
    } else {
      allowedIds = new Set<string>(fullGraph.nodeMap.keys());
    }

    const filteredNodes: GraphNode[] = [];
    const keptIds = new Set<string>();

    for (const id of allowedIds) {
      const node = fullGraph.nodeMap.get(id);
      if (!node) continue;
      if (!showOrphans && node.degree === 0 && id !== localTargetPath) continue;
      keptIds.add(id);
      filteredNodes.push({
        ...node,
        isFocus: scope === 'local' && id === localTargetPath,
      });
    }

    const filteredEdges = fullGraph.edgeList.filter(
      (e) => keptIds.has(e.source) && keptIds.has(e.target)
    );

    const neighbors = new Map<string, Set<string>>();
    for (const id of keptIds) neighbors.set(id, new Set());
    for (const e of filteredEdges) {
      neighbors.get(e.source)?.add(e.target);
      neighbors.get(e.target)?.add(e.source);
    }

    return { nodes: filteredNodes, edges: filteredEdges, neighborMap: neighbors };
  }, [fullGraph, localDepth, localTargetPath, scope, showOrphans]);

  // Seed initial positions for new nodes
  useEffect(() => {
    const map = simRef.current;
    const count = Math.max(nodes.length, 1);
    const radius = Math.min(360, Math.max(120, count * 11));

    nodes.forEach((node, i) => {
      if (layoutSeed > 0 || !map.has(node.id)) {
        if (node.isFocus) {
          map.set(node.id, { x: 0, y: 0, vx: 0, vy: 0 });
        } else {
          const angle = (i / count) * Math.PI * 2 + (hashString(node.id) % 100) * 0.01;
          const r = radius * (0.45 + ((hashString(node.id) % 55) / 100));
          map.set(node.id, {
            x: Math.cos(angle) * r,
            y: Math.sin(angle) * r,
            vx: 0,
            vy: 0,
          });
        }
      }
    });

    // Clean up removed nodes
    const activeIds = new Set(nodes.map((n) => n.id));
    for (const key of map.keys()) {
      if (!activeIds.has(key)) map.delete(key);
    }
    setTick((t) => t + 1);
  }, [nodes, layoutSeed]);

  // Force-directed simulation loop
  useEffect(() => {
    if (!physicsRunning || nodes.length === 0) return;
    let rafId = 0;
    let frames = 0;

    const step = () => {
      const map = simRef.current;
      const nCount = nodes.length;
      const repulsion = nCount > 80 ? 2800 : 4200;
      const springLen = nCount > 80 ? 95 : 120;
      const springK = 0.032;
      const gravity = 0.012;
      const damping = 0.82;

      // Repulsion (O(N^2), fast for <= 500 nodes)
      for (let i = 0; i < nCount; i++) {
        const a = nodes[i];
        const pa = map.get(a.id);
        if (!pa) continue;

        // Center gravity
        pa.vx -= pa.x * gravity;
        pa.vy -= pa.y * gravity;

        for (let j = i + 1; j < nCount; j++) {
          const b = nodes[j];
          const pb = map.get(b.id);
          if (!pb) continue;
          let dx = pb.x - pa.x;
          let dy = pb.y - pa.y;
          let distSq = dx * dx + dy * dy;
          if (distSq < 1) {
            dx = (Math.random() - 0.5) * 2;
            dy = (Math.random() - 0.5) * 2;
            distSq = 4;
          }
          const dist = Math.sqrt(distSq);
          const force = repulsion / distSq;
          const fx = (dx / dist) * force;
          const fy = (dy / dist) * force;
          pa.vx -= fx;
          pa.vy -= fy;
          pb.vx += fx;
          pb.vy += fy;
        }
      }

      // Spring attraction along edges
      for (const edge of edges) {
        const pa = map.get(edge.source);
        const pb = map.get(edge.target);
        if (!pa || !pb) continue;
        const dx = pb.x - pa.x;
        const dy = pb.y - pa.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const diff = dist - springLen;
        const fx = (dx / dist) * diff * springK;
        const fy = (dy / dist) * diff * springK;
        pa.vx += fx;
        pa.vy += fy;
        pb.vx -= fx;
        pb.vy -= fy;
      }

      // Integrate
      let totalEnergy = 0;
      for (const node of nodes) {
        const p = map.get(node.id);
        if (!p) continue;
        if (dragStateRef.current?.type === 'node' && dragStateRef.current.id === node.id) {
          p.vx = 0;
          p.vy = 0;
          continue;
        }
        p.vx *= damping;
        p.vy *= damping;
        const speed = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
        if (speed > 24) {
          p.vx = (p.vx / speed) * 24;
          p.vy = (p.vy / speed) * 24;
        }
        p.x += p.vx;
        p.y += p.vy;
        totalEnergy += speed;
      }

      frames += 1;
      setTick((t) => t + 1);

      // Sleep once settled (unless dragging)
      if (
        frames < 260 &&
        (totalEnergy / Math.max(nCount, 1) > 0.08 || dragStateRef.current?.type === 'node')
      ) {
        rafId = requestAnimationFrame(step);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [edges, layoutSeed, nodes, physicsRunning]);

  const screenToGraph = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const cam = cameraRef.current;
    return {
      x: (clientX - cx - cam.x) / cam.zoom,
      y: (clientY - cy - cam.y) / cam.zoom,
    };
  }, []);

  const handleFitToScreen = useCallback(() => {
    const svg = svgRef.current;
    if (!svg || nodes.length === 0) {
      setCamera({ x: 0, y: 0, zoom: 1 });
      return;
    }
    const rect = svg.getBoundingClientRect();
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of nodes) {
      const p = simRef.current.get(n.id);
      if (!p) continue;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    if (!Number.isFinite(minX)) {
      setCamera({ x: 0, y: 0, zoom: 1 });
      return;
    }
    const spanX = Math.max(120, maxX - minX + 140);
    const spanY = Math.max(120, maxY - minY + 140);
    const nextZoom = Math.min(2.2, Math.max(0.25, Math.min(rect.width / spanX, rect.height / spanY)));
    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;
    setCamera({
      x: -midX * nextZoom,
      y: -midY * nextZoom,
      zoom: nextZoom,
    });
  }, [nodes]);

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragStateRef.current;
    if (!drag) return;
    if (drag.type === 'pan') {
      const dx = e.clientX - drag.startClientX;
      const dy = e.clientY - drag.startClientY;
      setCamera((c) => ({ ...c, x: drag.origX + dx, y: drag.origY + dy }));
      return;
    }
    if (drag.type === 'node') {
      const pt = screenToGraph(e.clientX, e.clientY);
      const p = simRef.current.get(drag.id);
      if (p) {
        if (Math.hypot(pt.x - drag.startX, pt.y - drag.startY) > 3) {
          drag.moved = true;
        }
        p.x = pt.x;
        p.y = pt.y;
        p.vx = 0;
        p.vy = 0;
        setTick((t) => t + 1);
      }
    }
  };

  const handlePointerUp = () => {
    dragStateRef.current = null;
  };

  const searchNeedle = searchQuery.trim().toLowerCase();
  const activeHighlightId = hoveredId || selectedId;
  const activeNeighbors = activeHighlightId ? neighborMap.get(activeHighlightId) : undefined;
  const selectedNode = selectedId ? nodes.find((n) => n.id === selectedId) || null : null;

  const getNodeColor = (node: GraphNode): string => {
    if (node.kind === 'unresolved') return '#9ca3af';
    if (node.kind === 'tag') return '#8b5cf6';
    if (node.kind === 'base') return '#10b981';
    if (node.isFocus) return '#2563eb';
    const folder = node.folder || 'Vault root';
    return FOLDER_PALETTE[hashString(folder) % FOLDER_PALETTE.length];
  };

  const getNodeRadius = (node: GraphNode): number => {
    if (node.kind === 'tag') return 5.5;
    if (node.kind === 'unresolved') return 5;
    if (node.isFocus) return 10;
    return Math.min(13, 5.5 + Math.sqrt(node.degree) * 1.8);
  };

  return (
    <div className="relative flex h-[540px] min-h-[420px] w-full flex-col overflow-hidden rounded-xl border border-[var(--folio-line)] bg-[var(--folio-paper)]">
      {/* Top Graph Toolbar */}
      <div className="z-10 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--folio-line)] bg-[var(--folio-panel)]/95 px-3 py-2 backdrop-blur-sm">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-900 dark:text-neutral-100">
            <Network className="size-4 text-blue-600 dark:text-blue-400" />
            <span>Graph View</span>
          </div>

          {/* Global vs Local Scope */}
          <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--folio-line)] bg-[var(--folio-paper)] p-0.5">
            <button
              type="button"
              onClick={() => setScope('global')}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                scope === 'global'
                  ? 'bg-white text-neutral-900 shadow-2xs dark:bg-[#191918] dark:text-neutral-100'
                  : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400'
              }`}
            >
              <Globe className="size-3" />
              <span>Global</span>
            </button>
            <button
              type="button"
              disabled={!localTargetPath}
              onClick={() => setScope('local')}
              title={
                localTargetPath
                  ? `Local graph around ${localTargetPath}`
                  : 'Select a note to view its local graph'
              }
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-40 ${
                scope === 'local'
                  ? 'bg-white text-neutral-900 shadow-2xs dark:bg-[#191918] dark:text-neutral-100'
                  : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400'
              }`}
            >
              <Focus className="size-3" />
              <span>Local</span>
            </button>
          </div>

          {scope === 'local' && localTargetPath && (
            <div className="inline-flex items-center gap-1 rounded-md border border-[var(--folio-line)] bg-[var(--folio-paper)] px-2 py-1 text-[11px]">
              <span className="text-neutral-500">Depth:</span>
              {([1, 2] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setLocalDepth(d)}
                  className={`rounded px-1.5 py-0.2 font-mono text-[10px] font-semibold ${
                    localDepth === d
                      ? 'bg-blue-600 text-white'
                      : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          )}

          <span className="font-mono text-[11px] text-neutral-500 tabular-nums dark:text-neutral-400">
            {nodes.length} nodes · {edges.length} links
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-3 -translate-y-1/2 text-neutral-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Find node..."
              className="w-36 rounded-lg border border-[var(--folio-line)] bg-[var(--folio-paper)] py-1 pl-6 pr-2 text-xs text-neutral-900 outline-none focus:border-[var(--folio-action)] dark:text-neutral-100"
            />
          </div>

          <button
            type="button"
            onClick={() => setShowControls((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium transition-colors ${
              showControls
                ? 'border-[var(--folio-action)] bg-[var(--folio-tint)] text-[var(--folio-ink)]'
                : 'border-[var(--folio-line)] bg-[var(--folio-paper)] text-neutral-600 hover:text-neutral-900 dark:text-neutral-300'
            }`}
            title="Graph display options"
          >
            <SlidersHorizontal className="size-3.5" />
            <span className="hidden sm:inline">Display</span>
          </button>

          <button
            type="button"
            onClick={() => setPhysicsRunning((p) => !p)}
            className="rounded-lg border border-[var(--folio-line)] bg-[var(--folio-paper)] p-1.5 text-neutral-600 hover:text-neutral-900 dark:text-neutral-300 dark:hover:text-neutral-100"
            title={physicsRunning ? 'Pause physics' : 'Resume physics'}
          >
            {physicsRunning ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => {
              setLayoutSeed((s) => s + 1);
              setPhysicsRunning(true);
            }}
            className="rounded-lg border border-[var(--folio-line)] bg-[var(--folio-paper)] p-1.5 text-neutral-600 hover:text-neutral-900 dark:text-neutral-300 dark:hover:text-neutral-100"
            title="Re-layout graph"
          >
            <RotateCcw className="size-3.5" />
          </button>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[var(--folio-line)] bg-[var(--folio-paper)] p-1.5 text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100"
              title="Close Graph View"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Display Settings Popover */}
      {showControls && (
        <div className="z-20 flex flex-wrap items-center gap-3 border-b border-[var(--folio-line)] bg-[var(--folio-panel)]/95 px-3 py-2 text-xs">
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-neutral-700 dark:text-neutral-300">
            <input
              type="checkbox"
              checked={showTags}
              onChange={(e) => setShowTags(e.target.checked)}
              className="rounded"
            />
            <span>Tags</span>
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-neutral-700 dark:text-neutral-300">
            <input
              type="checkbox"
              checked={showUnresolved}
              onChange={(e) => setShowUnresolved(e.target.checked)}
              className="rounded"
            />
            <span>Unresolved links</span>
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-neutral-700 dark:text-neutral-300">
            <input
              type="checkbox"
              checked={showOrphans}
              onChange={(e) => setShowOrphans(e.target.checked)}
              className="rounded"
            />
            <span>Orphans</span>
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-neutral-700 dark:text-neutral-300">
            <input
              type="checkbox"
              checked={showBases}
              onChange={(e) => setShowBases(e.target.checked)}
              className="rounded"
            />
            <span>.base files</span>
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-neutral-700 dark:text-neutral-300">
            <input
              type="checkbox"
              checked={showArrows}
              onChange={(e) => setShowArrows(e.target.checked)}
              className="rounded"
            />
            <span>Arrows</span>
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-neutral-700 dark:text-neutral-300">
            <input
              type="checkbox"
              checked={showLabels === 'all'}
              onChange={(e) => setShowLabels(e.target.checked ? 'all' : 'auto')}
              className="rounded"
            />
            <span>Always show labels</span>
          </label>
        </div>
      )}

      {/* Interactive SVG Canvas */}
      <div className="relative flex-1 overflow-hidden">
        {nodes.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-xs text-neutral-500 dark:text-neutral-400">
            <Network className="size-8 opacity-30" />
            <p>No notes or links to display with current graph filters.</p>
          </div>
        ) : (
          <svg
            ref={svgRef}
            className="h-full w-full cursor-grab touch-none select-none active:cursor-grabbing"
            onPointerDown={(e) => {
              if (e.target === svgRef.current) {
                dragStateRef.current = {
                  type: 'pan',
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  origX: camera.x,
                  origY: camera.y,
                };
              }
            }}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={handlePointerUp}
            onWheel={(e) => {
              e.preventDefault();
              const factor = e.deltaY < 0 ? 1.1 : 0.9;
              setCamera((c) => ({
                ...c,
                zoom: Math.min(3.5, Math.max(0.2, c.zoom * factor)),
              }));
            }}
          >
            <defs>
              <marker
                id="graph-arrow"
                viewBox="0 0 10 10"
                refX="18"
                refY="5"
                markerWidth="5"
                markerHeight="5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="currentColor" className="text-neutral-400/70" />
              </marker>
            </defs>

            <g
              transform={`translate(${
                (svgRef.current?.clientWidth || 600) / 2 + camera.x
              }, ${(svgRef.current?.clientHeight || 420) / 2 + camera.y}) scale(${camera.zoom})`}
            >
              {/* Edges */}
              {edges.map((edge) => {
                const s = simRef.current.get(edge.source);
                const t = simRef.current.get(edge.target);
                if (!s || !t) return null;
                const isConnected =
                  activeHighlightId &&
                  (edge.source === activeHighlightId || edge.target === activeHighlightId);
                const dimmed = Boolean(activeHighlightId && !isConnected);
                return (
                  <line
                    key={edge.id}
                    x1={s.x}
                    y1={s.y}
                    x2={t.x}
                    y2={t.y}
                    stroke={
                      isConnected
                        ? '#3b82f6'
                        : edge.kind === 'tag'
                        ? 'rgba(139, 92, 246, 0.35)'
                        : 'rgba(148, 163, 184, 0.42)'
                    }
                    strokeWidth={isConnected ? 1.8 / camera.zoom : 1 / camera.zoom}
                    strokeDasharray={edge.kind === 'tag' ? '3 3' : undefined}
                    opacity={dimmed ? 0.14 : 1}
                    markerEnd={
                      showArrows && edge.kind === 'link' ? 'url(#graph-arrow)' : undefined
                    }
                  />
                );
              })}

              {/* Nodes */}
              {nodes.map((node) => {
                const p = simRef.current.get(node.id);
                if (!p) return null;
                const r = getNodeRadius(node);
                const color = getNodeColor(node);
                const isHovered = hoveredId === node.id;
                const isSelected = selectedId === node.id;
                const isNeighbor = Boolean(activeNeighbors?.has(node.id));
                const matchesSearch =
                  !searchNeedle || node.label.toLowerCase().includes(searchNeedle);

                const dimmed =
                  (activeHighlightId &&
                    !isHovered &&
                    !isSelected &&
                    !isNeighbor) ||
                  (Boolean(searchNeedle) && !matchesSearch);

                const shouldShowLabel =
                  showLabels === 'all' ||
                  isHovered ||
                  isSelected ||
                  isNeighbor ||
                  node.isFocus ||
                  (Boolean(searchNeedle) && matchesSearch) ||
                  (camera.zoom >= 0.95 && node.degree >= 2);

                return (
                  <g
                    key={node.id}
                    transform={`translate(${p.x}, ${p.y})`}
                    opacity={dimmed ? 0.22 : 1}
                    className="cursor-pointer"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      const pt = screenToGraph(e.clientX, e.clientY);
                      dragStateRef.current = {
                        type: 'node',
                        id: node.id,
                        startX: pt.x,
                        startY: pt.y,
                        moved: false,
                      };
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (dragStateRef.current?.type === 'node' && dragStateRef.current.moved) {
                        return;
                      }
                      setSelectedId(node.id);
                      if (e.metaKey || e.ctrlKey) {
                        if (node.path) onOpenNoteInNewTab(node.path);
                      }
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      if (node.kind === 'note' || node.kind === 'base') {
                        if (node.path) onOpenNote(node.path);
                      } else if (node.kind === 'unresolved') {
                        void vault.openOrCreateWikilink(node.label);
                      }
                    }}
                    onPointerEnter={() => setHoveredId(node.id)}
                    onPointerLeave={() =>
                      setHoveredId((curr) => (curr === node.id ? null : curr))
                    }
                  >
                    {(isSelected || isHovered || node.isFocus) && (
                      <circle
                        r={r + 4 / camera.zoom}
                        fill="none"
                        stroke={color}
                        strokeWidth={1.6 / camera.zoom}
                        opacity={0.55}
                      />
                    )}
                    <circle
                      r={r}
                      fill={node.kind === 'unresolved' ? 'transparent' : color}
                      stroke={color}
                      strokeWidth={node.kind === 'unresolved' ? 1.6 / camera.zoom : 1 / camera.zoom}
                      strokeDasharray={node.kind === 'unresolved' ? '2 2' : undefined}
                    />
                    {shouldShowLabel && (
                      <text
                        y={r + 11 / Math.max(camera.zoom, 0.7)}
                        textAnchor="middle"
                        fontSize={11 / Math.max(Math.min(camera.zoom, 1.3), 0.75)}
                        className="pointer-events-none fill-neutral-700 font-medium dark:fill-neutral-200"
                      >
                        {node.label.length > 26
                          ? `${node.label.slice(0, 24)}…`
                          : node.label}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          </svg>
        )}

        {/* Zoom Controls (Bottom Right) */}
        <div className="absolute bottom-3 right-3 flex items-center gap-1 rounded-lg border border-[var(--folio-line)] bg-[var(--folio-panel)]/90 p-1 shadow-xs backdrop-blur-sm">
          <button
            type="button"
            onClick={() =>
              setCamera((c) => ({ ...c, zoom: Math.min(3.5, c.zoom * 1.2) }))
            }
            className="rounded p-1.5 text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800"
            title="Zoom in"
          >
            <ZoomIn className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={() =>
              setCamera((c) => ({ ...c, zoom: Math.max(0.2, c.zoom / 1.2) }))
            }
            className="rounded p-1.5 text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800"
            title="Zoom out"
          >
            <ZoomOut className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={handleFitToScreen}
            className="rounded p-1.5 text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800"
            title="Fit graph to view"
          >
            <Maximize2 className="size-3.5" />
          </button>
        </div>

        {/* Selected Node Inspector (Bottom Left) */}
        {selectedNode && (
          <div className="absolute bottom-3 left-3 z-10 w-64 rounded-xl border border-[var(--folio-line)] bg-[var(--folio-panel)]/95 p-3 shadow-md backdrop-blur-sm">
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                {selectedNode.kind === 'tag' ? (
                  <Hash className="size-3.5 shrink-0 text-violet-500" />
                ) : selectedNode.kind === 'base' ? (
                  <Database className="size-3.5 shrink-0 text-emerald-500" />
                ) : (
                  <FileText className="size-3.5 shrink-0 text-blue-500" />
                )}
                <span className="truncate text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                  {selectedNode.label}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className="rounded p-0.5 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
              >
                <X className="size-3" />
              </button>
            </div>

            {selectedNode.folder && (
              <div className="mt-0.5 truncate text-[11px] text-neutral-500 dark:text-neutral-400">
                {selectedNode.folder}
              </div>
            )}

            <div className="mt-2 flex items-center gap-3 font-mono text-[10px] text-neutral-500 dark:text-neutral-400">
              <span>{selectedNode.inDegree} in</span>
              <span>{selectedNode.outDegree} out</span>
              <span className="capitalize">{selectedNode.kind}</span>
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {(selectedNode.kind === 'note' || selectedNode.kind === 'base') &&
                selectedNode.path && (
                  <>
                    <button
                      type="button"
                      onClick={() => onOpenNote(selectedNode.path!)}
                      className="inline-flex items-center gap-1 rounded-md folio-primary px-2 py-1 text-[11px] font-medium text-white"
                    >
                      <span>Open</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenNoteInNewTab(selectedNode.path!)}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--folio-line)] bg-[var(--folio-paper)] px-2 py-1 text-[11px] font-medium text-neutral-700 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800"
                      title="Open in new tab"
                    >
                      <SquarePlus className="size-3" />
                      <span>New tab</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setLocalTargetPath(selectedNode.path!);
                        setScope('local');
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--folio-line)] bg-[var(--folio-paper)] px-2 py-1 text-[11px] font-medium text-neutral-700 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800"
                      title="Focus local graph on this note"
                    >
                      <Focus className="size-3" />
                      <span>Local</span>
                    </button>
                  </>
                )}

              {selectedNode.kind === 'unresolved' && (
                <button
                  type="button"
                  onClick={() => void vault.openOrCreateWikilink(selectedNode.label)}
                  className="inline-flex items-center gap-1 rounded-md folio-primary px-2 py-1 text-[11px] font-medium text-white"
                >
                  <FilePlus2 className="size-3" />
                  <span>Create Note</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
