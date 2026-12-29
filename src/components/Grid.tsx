import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Cell } from "./Cell";
import type { GridStats } from "./StatusBar";
import { ColumnFilterPopover } from "./ColumnFilterPopover";
import {
  type ColumnFilter,
  isColumnFilterActive,
  toBackendCriteria,
} from "../utils/filterRules";
import { hasOpenBlockingOverlay, shouldYieldShortcutToOverlay } from "../utils/shortcuts";
import { computeAllColumnAlignments, type CellAlign } from "../utils/colAlignment";
import { IconFilter } from "../icons";

const ROW_HEIGHT = 28;
const OVERSCAN = 10;
const FETCH_DEBOUNCE_MS = 50;
const MAX_CACHE_ROWS = 20000;
export const MIN_GUTTER_WIDTH = 48;

/**
 * Computes the row-number gutter width based on total row count.
 * Scales dynamically to ensure large row numbers (e.g. 500k, 1M+ rows)
 * fit with comfortable padding and never cause column headers to misalign.
 */
export function computeGutterWidth(rowCount: number): number {
  if (rowCount <= 0) return MIN_GUTTER_WIDTH;
  const digits = String(rowCount).length;
  const needed = digits * 10 + 16;
  return Math.max(MIN_GUTTER_WIDTH, needed);
}

const HEADER_HEIGHT = ROW_HEIGHT;
const MIN_ROW_HEIGHT = 18;
export const MIN_COL_WIDTH = 40;
export const MIN_CHROME_COL_WIDTH = 64;
export const CHROME_HEADER_FILTER_RESERVE = 48;
export const DEFAULT_COL_WIDTH = 100;
export const MAX_AUTOFIT_COL_WIDTH = 800;
export const CELL_HORIZONTAL_PADDING = 24;
export const INITIAL_AUTOFIT_SAMPLE_ROWS = 100;
const COPY_CHUNK_ROWS = 5000;

/**
 * Returns the longest line in a potentially multiline text string.
 */
export function getLongestLine(text: string): string {
  if (!text.includes("\n")) return text;
  return text.split("\n").reduce((a, b) => (b.length > a.length ? b : a), "");
}

/**
 * Measures text width using Canvas 2D when available, with a resilient fallback.
 */
export function measureTextWidth(text: string, font?: string): number {
  if (!text) return 0;
  if (typeof document !== "undefined") {
    try {
      const holder = measureTextWidth as unknown as { _canvas?: HTMLCanvasElement };
      const canvas = holder._canvas || (holder._canvas = document.createElement("canvas"));
      const context = canvas.getContext("2d");
      if (context) {
        if (font) context.font = font;
        const metrics = context.measureText(text);
        if (metrics && metrics.width > 0) {
          return metrics.width;
        }
      }
    } catch {
      // Fall through to fallback
    }
  }

  // Fallback: character-based estimate (e.g. in headless vitest)
  let width = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      width += 14;
    } else {
      width += 8;
    }
  }
  return width;
}

const MONO_FONT_FAMILY = '"Gigagrid Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

/**
 * Retrieves the effective font string from a container DOM element.
 */
export function getGridFont(container: HTMLElement | null): string {
  if (typeof window === "undefined" || !container) {
    return `13px ${MONO_FONT_FAMILY}`;
  }
  const style = window.getComputedStyle(container);
  const size = style.fontSize || "13px";
  const family = style.fontFamily || MONO_FONT_FAMILY;
  const weight = style.fontWeight || "400";
  return `${weight} ${size} ${family}`;
}

/**
 * Pure function: calculates the optimal width for a column based on its content,
 * checking the header text, chrome column label, and all supplied rows.
 * Clamped between minWidth (default 40px) and maxWidth (default 800px).
 */
export function computeAutoFitColWidth(
  colIndex: number,
  rows: Iterable<string[] | undefined>,
  measureText: (text: string) => number,
  headerText?: string,
  minWidth: number = MIN_COL_WIDTH,
  maxWidth: number = MAX_AUTOFIT_COL_WIDTH,
  padding: number = CELL_HORIZONTAL_PADDING,
  chromeReserve: number = 0,
): number {
  let maxTextWidth = 0;

  if (headerText) {
    const line = getLongestLine(headerText);
    maxTextWidth = Math.max(maxTextWidth, measureText(line));
  }

  for (const row of rows) {
    if (row && colIndex < row.length) {
      const val = row[colIndex];
      if (val) {
        const line = getLongestLine(val);
        const w = measureText(line);
        if (w > maxTextWidth) {
          maxTextWidth = w;
        }
      }
    }
  }

  const chromeLabel = String(colIndex + 1);
  const chromeWidth = measureText(chromeLabel) + Math.max(padding, chromeReserve);
  const calculated = Math.ceil(Math.max(maxTextWidth + padding, chromeWidth));
  return Math.min(maxWidth, Math.max(minWidth, calculated));
}

/**
 * Scans rows to determine the maximum column count across all sampled rows.
 */
export function getMaxColCount(rows: Iterable<string[] | undefined>): number {
  let maxCols = 0;
  for (const row of rows) {
    if (row && row.length > maxCols) {
      maxCols = row.length;
    }
  }
  return maxCols;
}

/**
 * Pure function: calculates the optimal width for all columns based on content and headers.
 * Returns a mapping of column index to optimal width.
 */
export function computeAutoFitAllColWidths(
  rows: Iterable<string[] | undefined>,
  colCount: number,
  measureText: (text: string) => number,
  headerRow?: string[],
  minWidth: number = MIN_COL_WIDTH,
  maxWidth: number = MAX_AUTOFIT_COL_WIDTH,
  padding: number = CELL_HORIZONTAL_PADDING,
  chromeReserve: number = 0,
): Record<number, number> {
  const result: Record<number, number> = {};
  for (let c = 0; c < colCount; c++) {
    result[c] = computeAutoFitColWidth(
      c,
      rows,
      measureText,
      headerRow?.[c],
      minWidth,
      maxWidth,
      padding,
      chromeReserve,
    );
  }
  return result;
}

/**
 * Browser engines enforce a hard limit on DOM element dimensions (e.g. Chrome/WebKit ~33.55M px).
 * For a 28px row height, this limit is reached around ~1.198 million rows (33,554,428 / 28).
 * When theoretical height exceeds this threshold, virtual scrolling downscales the scrollbar container
 * to stay safely within browser limits and maps physical scroll offsets to virtual row space.
 */
export const MAX_SCROLL_CONTAINER_HEIGHT = 15_000_000;

export interface ScrollMetrics {
  totalRows: number;
  rowHeight: number;
  viewportHeight: number;
  topCover: number;
  modelHeight: number;
  containerHeight: number;
  maxPhysicalScroll: number;
  maxVirtualScroll: number;
  scale: number;
  isScaled: boolean;
}

export function computeScrollMetrics(
  totalRows: number,
  rowHeight: number,
  viewportHeight: number,
  topCover: number = 0,
  maxContainerHeight: number = MAX_SCROLL_CONTAINER_HEIGHT,
): ScrollMetrics {
  const modelHeight = Math.max(0, totalRows * rowHeight);
  if (totalRows <= 0 || rowHeight <= 0 || viewportHeight <= 0) {
    return {
      totalRows,
      rowHeight,
      viewportHeight,
      topCover,
      modelHeight,
      containerHeight: modelHeight,
      maxPhysicalScroll: 0,
      maxVirtualScroll: 0,
      scale: 1,
      isScaled: false,
    };
  }

  const isScaled = modelHeight > maxContainerHeight;
  const containerHeight = isScaled ? maxContainerHeight : modelHeight;
  const maxPhysicalScroll = Math.max(0, topCover + containerHeight - viewportHeight);
  const maxVirtualScroll = Math.max(0, topCover + modelHeight - viewportHeight);
  const scale = isScaled && maxPhysicalScroll > 0 ? maxVirtualScroll / maxPhysicalScroll : 1;

  return {
    totalRows,
    rowHeight,
    viewportHeight,
    topCover,
    modelHeight,
    containerHeight,
    maxPhysicalScroll,
    maxVirtualScroll,
    scale,
    isScaled,
  };
}

export function physicalToVirtualScrollTop(
  physicalScrollTop: number,
  metrics: ScrollMetrics,
): number {
  if (!metrics.isScaled || metrics.maxPhysicalScroll <= 0) {
    return Math.max(0, Math.min(physicalScrollTop, metrics.maxVirtualScroll));
  }
  const clampedPhysical = Math.max(0, Math.min(physicalScrollTop, metrics.maxPhysicalScroll));
  return (clampedPhysical / metrics.maxPhysicalScroll) * metrics.maxVirtualScroll;
}

export function virtualToPhysicalScrollTop(
  virtualScrollTop: number,
  metrics: ScrollMetrics,
): number {
  if (!metrics.isScaled || metrics.maxVirtualScroll <= 0) {
    return Math.max(0, Math.min(virtualScrollTop, metrics.maxPhysicalScroll));
  }
  const clampedVirtual = Math.max(0, Math.min(virtualScrollTop, metrics.maxVirtualScroll));
  return (clampedVirtual / metrics.maxVirtualScroll) * metrics.maxPhysicalScroll;
}

export function computeDomRowTop(
  offset: number,
  rowHeight: number,
  physicalScrollTop: number,
  virtualScrollTop: number,
  isScaled: boolean,
): number {
  if (!isScaled) {
    return offset * rowHeight;
  }
  return physicalScrollTop + (offset * rowHeight - virtualScrollTop);
}

export function computeCellBackground(isSel: boolean, isFrozenCol: boolean): string | undefined {
  if (isFrozenCol) {
    return isSel
      ? "linear-gradient(rgba(70,130,255,0.25), rgba(70,130,255,0.25)) var(--bg)"
      : "var(--bg)";
  }
  return isSel ? "rgba(70,130,255,0.25)" : undefined;
}

/**
 * Computes background, font color, and font weight styling for header cells
 * (row number gutters and chrome column number cells) when selected.
 * Layering the semi-transparent highlight over baseBg prevents underlying
 * virtualized data from bleeding through during scroll.
 */
export function computeHeaderCellHighlight(
  isSel: boolean,
  baseBg: string = "var(--header-bg)",
): { background?: string; color?: string; fontWeight?: CSSProperties["fontWeight"] } {
  if (!isSel) return {};
  return {
    background: `linear-gradient(var(--header-highlight-bg, rgba(57, 108, 216, 0.18)), var(--header-highlight-bg, rgba(57, 108, 216, 0.18))) ${baseBg}`,
    color: "var(--header-highlight-fg, var(--primary, #396cd8))",
    fontWeight: 600,
  };
}

export interface VisibleRange {
  start: number;
  count: number;
}

/**
 * Pure: given scroll position + viewport size, compute the row range to
 * fetch — visible rows plus an overscan buffer on each side, clipped to
 * [0, totalRows). No IPC, no state — unit-testable in isolation.
 */
export function computeWindow(
  scrollTop: number,
  rowHeight: number,
  viewportHeight: number,
  totalRows: number,
  overscan: number,
): VisibleRange {
  if (totalRows <= 0 || viewportHeight <= 0 || rowHeight <= 0) {
    return { start: 0, count: 0 };
  }
  const rawStart = Math.floor(scrollTop / rowHeight) - overscan;
  const rawEnd = Math.ceil((scrollTop + viewportHeight) / rowHeight) + overscan;
  const start = Math.max(0, rawStart);
  const end = Math.min(totalRows, rawEnd);
  return { start, count: Math.max(0, end - start) };
}

/**
 * Fetches `count` rows starting at `start` via `fetchChunk`, split into
 * `chunkSize`-sized round trips instead of one big call — a selection of
 * hundreds of thousands of rows fetched in a single `get_rows` invoke means
 * a single Tauri IPC response tens of MB wide, which is exactly the kind of
 * payload the IPC transport can choke on (rows silently coming back blank
 * rather than a clean error). No IPC, no state — unit-testable in isolation
 * against a fake `fetchChunk`, same pattern as `computeWindow`.
 */
export async function fetchRowsInChunks(
  start: number,
  count: number,
  chunkSize: number,
  fetchChunk: (chunkStart: number, chunkCount: number) => Promise<string[][]>,
): Promise<string[][]> {
  const allRows: string[][] = [];
  for (let offset = 0; offset < count; offset += chunkSize) {
    const chunkCount = Math.min(chunkSize, count - offset);
    const chunk = await fetchChunk(start + offset, chunkCount);
    allRows.push(...chunk);
  }
  return allRows;
}

interface GridProps {
  tabId: number;
  rowCount: number;
  showGridChrome: boolean;
  freezeHeader: boolean;
  freezeCols: number;
  onFreezeColsChange: (freezeCols: number) => void;
  onStatsChange?: (stats: GridStats) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onError?: (message: string | null) => void;
  // Row insert/delete (and undo/redo of either) change the logical row
  // count out from under `rowCount`, which App.tsx owns — this pushes the
  // fresh count back up so it doesn't go stale.
  onRowCountChange?: (rowCount: number) => void;
  viewActive: boolean;
  filterActive?: boolean;
  sortActive?: boolean;
  columnFilters?: Record<number, ColumnFilter>;
  onColumnFiltersChange?: (filters: Record<number, ColumnFilter>, newRowCount: number) => void;
  filterEdits?: Set<string>;
  onFilterEditsChange?: (edits: Set<string>) => void;
  onSortChange: (active: boolean, rowCount: number) => void;
}

interface ContextMenuState {
  x: number;
  y: number;
  kind: "row" | "col";
  index: number;
}

export interface CellPos {
  row: number;
  col: number;
}

export interface GridHandle {
  scrollToRow: (row: number) => void;
  scrollToCol: (col: number) => void;
  selectCell: (row: number, col: number) => void;
  selectAll: () => void;
  invalidateCache: () => void;
  autoFitCol?: (col: number) => void;
  autoFitAllCols?: () => void;
  openFilter?: (col?: number) => void;
}

/**
 * Computes 0-based cell coordinates covering all rows and columns in the sheet.
 * Returns null if the sheet has no rows or columns.
 */
export function computeSelectAllBounds(
  rowCount: number,
  colCount: number,
): { start: CellPos; end: CellPos } | null {
  if (rowCount <= 0 || colCount <= 0) return null;
  return {
    start: { row: 0, col: 0 },
    end: { row: rowCount - 1, col: colCount - 1 },
  };
}

export const Grid = forwardRef<GridHandle, GridProps>(function Grid({
  tabId,
  rowCount,
  showGridChrome,
  freezeHeader,
  freezeCols,
  onFreezeColsChange,
  onStatsChange,
  onDirtyChange,
  onError,
  onRowCountChange,
  viewActive,
  filterActive,
  sortActive,
  columnFilters,
  onColumnFiltersChange,
  filterEdits,
  onFilterEditsChange,
  onSortChange,
}, ref) {
  const containerRef = useRef<HTMLDivElement>(null);
  const fetchTimer = useRef<number | null>(null);
  const statsRequestId = useRef(0);
  const [scrollTop, setScrollTop] = useState(0);
  const rafScrollId = useRef<number | null>(null);
  const pendingScrollTop = useRef(0);

  useEffect(() => {
    return () => {
      if (rafScrollId.current !== null) {
        window.cancelAnimationFrame(rafScrollId.current);
      }
    };
  }, []);

  function handleScroll(e: React.UIEvent<HTMLDivElement>) {
    pendingScrollTop.current = e.currentTarget.scrollTop;
    if (rafScrollId.current === null) {
      rafScrollId.current = window.requestAnimationFrame(() => {
        rafScrollId.current = null;
        setScrollTop(pendingScrollTop.current);
      });
    }
  }

  const [viewportHeight, setViewportHeight] = useState(0);
  const [rowsByIndex, setRowsByIndex] = useState<Map<number, string[]>>(new Map());
  const [selStart, setSelStart] = useState<CellPos | null>(null);
  const [selEnd, setSelEnd] = useState<CellPos | null>(null);
  const [editingCell, setEditingCell] = useState<CellPos | null>(null);
  const [rowHeight, setRowHeight] = useState(ROW_HEIGHT);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [activeFilterPopover, setActiveFilterPopover] = useState<{
    col: number;
    colName?: string;
    anchor: { x: number; y: number };
  } | null>(null);
  const gutterWidth = computeGutterWidth(rowCount);

  // When freezeHeader is on, row 0 is permanently shown via the frozen bar and
  // is excluded from the normal scrollable list entirely (not just hidden) —
  // otherwise its vacated absolute-position slot stays empty and every row
  // below it renders one rowHeight too low, showing as a gap under the frozen
  // bar. scrollableRowCount/fetchStart below keep scrollTop, computeWindow's
  // range, and each row's rendered `top` all agreeing on the same coordinate
  // space (offset 0 = the first SCROLLABLE row, i.e. logical row 1 here).
  const scrollableRowCount = freezeHeader ? Math.max(0, rowCount - 1) : rowCount;
  const topCover = (showGridChrome ? HEADER_HEIGHT : 0) + (freezeHeader && rowCount > 0 ? HEADER_HEIGHT : 0);
  const metrics = computeScrollMetrics(scrollableRowCount, rowHeight, viewportHeight, topCover);
  const virtualScrollTop = physicalToVirtualScrollTop(scrollTop, metrics);
  const range = computeWindow(virtualScrollTop, rowHeight, viewportHeight, scrollableRowCount, OVERSCAN);

  // Bumped by invalidateCache() and included in both fetch effects' own
  // dependency arrays below — those arrays deliberately track `range`/
  // `rowCount`/`freezeHeader` only (see the eslint-disable on each), which
  // don't necessarily change when the cache is cleared for a reason OTHER
  // than scrolling/resizing (undo/redo, replace, insert/delete row/col).
  // Without this, clearing `rowsByIndex` with the viewport otherwise
  // unchanged left every visible row (and the frozen row 0, breaking
  // colCount) permanently stuck on the "…" placeholder — nothing was left
  // to prompt a refetch.
  const [cacheGeneration, setCacheGeneration] = useState(0);
  // App.tsx passes an inline `(stats) => updateTab(...)` — a new function
  // identity every App render, independent of whether selection/data
  // actually changed. Reading it through a ref (instead of putting it in
  // the stats-effect's own deps below) means that effect only re-runs when
  // the SELECTION/DATA changes, not on every App render — including the
  // App render its own last call just triggered, which previously formed
  // an infinite effect->setState->render->effect loop ("Maximum update
  // depth exceeded").
  const onStatsChangeRef = useRef(onStatsChange);
  useEffect(() => {
    onStatsChangeRef.current = onStatsChange;
  });

  const lastEmittedStatsRef = useRef<string>("");
  const emitStats = (stats: GridStats) => {
    const key = JSON.stringify(stats);
    if (key === lastEmittedStatsRef.current) return;
    lastEmittedStatsRef.current = key;
    onStatsChangeRef.current?.(stats);
  };
  const [colWidths, setColWidths] = useState<Record<number, number>>({});
  const [colAlignments, setColAlignments] = useState<Record<number, CellAlign>>({});
  const selectingRef = useRef(false);
  const hasAutoFittedRef = useRef(false);

  useEffect(() => {
    hasAutoFittedRef.current = false;
    setColWidths({});
    setColAlignments({});
    setRowsByIndex(new Map());
  }, [tabId]);

  useEffect(() => {
    if (!hasAutoFittedRef.current || rowsByIndex.size === 0) return;
    const sample: Array<string[] | undefined> = [];
    const limit = Math.min(rowCount, INITIAL_AUTOFIT_SAMPLE_ROWS);
    for (let r = 0; r < limit; r++) {
      const row = rowsByIndex.get(r);
      if (row) sample.push(row);
    }
    if (sample.length === 0) return;
    const count = Math.max(sample[0]?.length ?? 0, getMaxColCount(sample));
    setColAlignments(computeAllColumnAlignments(sample, count, freezeHeader));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [freezeHeader]);

  function autoFitCol(colIndex: number) {
    const font = getGridFont(containerRef.current);
    const measure = (text: string) => measureTextWidth(text, font);
    const fitMinWidth = showGridChrome ? MIN_CHROME_COL_WIDTH : MIN_COL_WIDTH;
    const chromeReserve = showGridChrome ? CHROME_HEADER_FILTER_RESERVE : 0;

    // If the clicked column is part of a full-column selection spanning multiple columns,
    // auto-fit all selected columns (Excel behavior)
    let colsToFit = [colIndex];
    if (
      selStart &&
      selEnd &&
      Math.min(selStart.row, selEnd.row) === 0 &&
      Math.max(selStart.row, selEnd.row) >= rowCount - 1 &&
      colIndex >= Math.min(selStart.col, selEnd.col) &&
      colIndex <= Math.max(selStart.col, selEnd.col)
    ) {
      const minCol = Math.min(selStart.col, selEnd.col);
      const maxCol = Math.max(selStart.col, selEnd.col);
      colsToFit = [];
      for (let c = minCol; c <= maxCol; c++) {
        colsToFit.push(c);
      }
    }

    setColWidths((prev) => {
      const next = { ...prev };
      for (const c of colsToFit) {
        next[c] = computeAutoFitColWidth(
          c,
          rowsByIndex.values(),
          measure,
          rowsByIndex.get(0)?.[c],
          fitMinWidth,
          MAX_AUTOFIT_COL_WIDTH,
          CELL_HORIZONTAL_PADDING,
          chromeReserve,
        );
      }
      return next;
    });
  }

  function autoFitAllCols() {
    const font = getGridFont(containerRef.current);
    const measure = (text: string) => measureTextWidth(text, font);
    const count = Math.max(getEffectiveColCount(), getMaxColCount(rowsByIndex.values()));
    const fitMinWidth = showGridChrome ? MIN_CHROME_COL_WIDTH : MIN_COL_WIDTH;
    const chromeReserve = showGridChrome ? CHROME_HEADER_FILTER_RESERVE : 0;
    setColWidths((prev) => ({
      ...prev,
      ...computeAutoFitAllColWidths(
        rowsByIndex.values(),
        count,
        measure,
        rowsByIndex.get(0),
        fitMinWidth,
        MAX_AUTOFIT_COL_WIDTH,
        CELL_HORIZONTAL_PADDING,
        chromeReserve,
      ),
    }));
  }

  function startColResize(e: React.MouseEvent, colIndex: number) {
    e.preventDefault();
    e.stopPropagation();
    if (e.detail === 2) {
      autoFitCol(colIndex);
      return;
    }
    const startX = e.clientX;
    const startWidth = colWidths[colIndex] ?? DEFAULT_COL_WIDTH;
    let hasMoved = false;
    function onMove(ev: MouseEvent) {
      if (!hasMoved && Math.abs(ev.clientX - startX) < 2) return;
      hasMoved = true;
      const next = Math.max(MIN_COL_WIDTH, startWidth + (ev.clientX - startX));
      setColWidths((prev) => ({ ...prev, [colIndex]: next }));
    }
    function onUp() {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  function startRowResize(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    const startHeight = rowHeight;
    function onMove(ev: MouseEvent) {
      const next = Math.max(MIN_ROW_HEIGHT, startHeight + (ev.clientY - startY));
      setRowHeight(next);
    }
    function onUp() {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  useEffect(() => {
    const onMouseUp = () => {
      selectingRef.current = false;
    };
    window.addEventListener("mouseup", onMouseUp);
    return () => window.removeEventListener("mouseup", onMouseUp);
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    setViewportHeight(el.clientHeight);
    const observer = new ResizeObserver(() => setViewportHeight(el.clientHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    // "click" (not "mousedown") so the menu's OWN item clicks — which fire
    // mousedown+click on the same target — aren't immediately closed out
    // from under themselves before their onClick handler runs.
    window.addEventListener("click", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [contextMenu]);

  // Shared by the imperative handle (goto/search) and keyboard navigation
  // (arrow keys) — every caller that moves the cursor/selection needs the
  // new position scrolled into view the same way.
  // Scrolls (row, col) into view ONLY if it isn't already fully visible —
  // an unconditional snap-to-position on every arrow-key press (the
  // original behavior) re-centers the viewport even when the target cell
  // was already on screen, which reads as the grid scrolling on its own
  // for no reason. `topCover`/`leftCover` account for the sticky
  // header/frozen-row bar and row-number gutter visually covering part of
  // the scrollable area even though it's still within scrollTop/scrollLeft
  // range — a cell freshly scrolled to `visibleTop` would otherwise sit
  // right underneath those bars, invisible.
  function scrollCellIntoView(row: number, col: number) {
    const el = containerRef.current;
    if (!el) return;
    const offset = freezeHeader ? Math.max(0, row - 1) : row;
    // rows/cells render inside a wrapper that sits AFTER the sticky
    // header/gutter in normal flow — those bars still consume real flow
    // space even though they're pinned visually, so a row/col's actual
    // position within the scrollable content is offset by topCover/leftCover,
    // not just the local offset*rowHeight / summed colWidths. Omitting this
    // here previously under-scrolled by exactly that many px, leaving the
    // target cell still clipped at the bottom/right edge after "jumping" to it.
    const virtualRowTop = topCover + offset * rowHeight;
    const virtualRowBottom = virtualRowTop + rowHeight;
    const visibleTop = virtualScrollTop + topCover;
    const visibleBottom = virtualScrollTop + el.clientHeight;
    if (virtualRowTop < visibleTop) {
      const targetVirtual = virtualRowTop - topCover;
      el.scrollTop = virtualToPhysicalScrollTop(targetVirtual, metrics);
    } else if (virtualRowBottom > visibleBottom) {
      const targetVirtual = virtualRowBottom - el.clientHeight;
      el.scrollTop = virtualToPhysicalScrollTop(targetVirtual, metrics);
    }

    const leftCover = showGridChrome ? gutterWidth : 0;
    let colLeft = leftCover;
    for (let c = 0; c < col; c++) colLeft += colWidths[c] ?? DEFAULT_COL_WIDTH;
    const colRight = colLeft + (colWidths[col] ?? DEFAULT_COL_WIDTH);
    const visibleLeft = el.scrollLeft + leftCover;
    const visibleRight = el.scrollLeft + el.clientWidth;
    if (colLeft < visibleLeft) {
      el.scrollLeft = colLeft - leftCover;
    } else if (colRight > visibleRight) {
      el.scrollLeft = colRight - el.clientWidth;
    }
  }

  function getEffectiveColCount(): number {
    const r0 = rowsByIndex.get(0);
    if (r0) return r0.length;
    for (const row of rowsByIndex.values()) {
      if (row && row.length > 0) return row.length;
    }
    return 0;
  }

  function selectAll() {
    const colCount = getEffectiveColCount();
    const b = computeSelectAllBounds(rowCount, colCount);
    if (!b) return;
    setSelStart(b.start);
    setSelEnd(b.end);
    containerRef.current?.focus();
  }

  useImperativeHandle(ref, () => ({
    scrollToRow: (row: number) => {
      const el = containerRef.current;
      if (!el) return;
      const offset = freezeHeader ? Math.max(0, row - 1) : row;
      const targetVirtual = offset * rowHeight;
      el.scrollTop = virtualToPhysicalScrollTop(targetVirtual, metrics);
    },
    scrollToCol: (col: number) => {
      const el = containerRef.current;
      if (!el) return;
      let left = 0;
      for (let c = 0; c < col; c++) left += colWidths[c] ?? DEFAULT_COL_WIDTH;
      el.scrollLeft = left;
    },
    selectCell: (row: number, col: number) => {
      setSelStart({ row, col });
      setSelEnd({ row, col });
      scrollCellIntoView(row, col);
    },
    selectAll,
    invalidateCache,
    autoFitCol,
    autoFitAllCols,
    openFilter: (col?: number) => {
      const targetCol = col ?? selEnd?.col ?? 0;
      const rect = containerRef.current?.getBoundingClientRect();
      const x = (rect?.left ?? 100) + 120;
      const y = (rect?.top ?? 100) + (showGridChrome ? HEADER_HEIGHT : 0) + 10;
      openFilterPopoverForCol(targetCol, x, y);
    },
  }));

  function applyInitialSampleMetrics(rows: string[][]) {
    hasAutoFittedRef.current = true;
    const font = getGridFont(containerRef.current);
    const measure = (text: string) => measureTextWidth(text, font);
    const count = Math.max(rows[0]?.length ?? 0, getMaxColCount(rows));
    const fitMinWidth = showGridChrome ? MIN_CHROME_COL_WIDTH : MIN_COL_WIDTH;
    const chromeReserve = showGridChrome ? CHROME_HEADER_FILTER_RESERVE : 0;
    const autoWidths = computeAutoFitAllColWidths(
      rows,
      count,
      measure,
      rows[0],
      fitMinWidth,
      MAX_AUTOFIT_COL_WIDTH,
      CELL_HORIZONTAL_PADDING,
      chromeReserve,
    );
    setColWidths((prev) => ({ ...autoWidths, ...prev }));
    setColAlignments(computeAllColumnAlignments(rows, count, freezeHeader));
  }

  useEffect(() => {
    if (range.count === 0) return;
    const fetchStart = freezeHeader ? range.start + 1 : range.start;
    let missing = false;
    for (let r = fetchStart; r < fetchStart + range.count; r++) {
      if (!rowsByIndex.has(r)) {
        missing = true;
        break;
      }
    }
    if (!missing) return;

    if (fetchTimer.current !== null) window.clearTimeout(fetchTimer.current);
    fetchTimer.current = window.setTimeout(() => {
      const PREFETCH_PADDING = 50;
      const actualStart = Math.max(0, fetchStart - PREFETCH_PADDING);
      const actualEnd = Math.min(rowCount, fetchStart + range.count + PREFETCH_PADDING);
      const actualCount = actualEnd - actualStart;

      invoke<string[][]>("get_rows", { tabId, start: actualStart, count: actualCount })
        .then((rows) => {
          setRowsByIndex((prev) => {
            let next: Map<number, string[]>;
            if (prev.size + rows.length > MAX_CACHE_ROWS) {
              next = new Map<number, string[]>();
              const rowZero = prev.get(0);
              if (rowZero) next.set(0, rowZero);
              for (const [r, rowData] of prev.entries()) {
                if (r >= actualStart - 1000 && r <= actualEnd + 1000) {
                  next.set(r, rowData);
                }
              }
            } else {
              next = new Map(prev);
            }
            const rowZero = prev.get(0);
            if (rowZero) next.set(0, rowZero);
            rows.forEach((row, i) => next.set(actualStart + i, row));
            return next;
          });
          if (!hasAutoFittedRef.current && actualStart === 0 && rows.length > 0) {
            applyInitialSampleMetrics(rows);
          }
          onError?.(null);
        })
        .catch((err) => {
          const msg = typeof err === "string" ? err : (err?.message || "Failed to load rows");
          onError?.(msg);
        });
    }, FETCH_DEBOUNCE_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range.start, range.count, freezeHeader, cacheGeneration]);

  useEffect(() => {
    if (rowCount === 0) return;
    if (rowsByIndex.has(0)) return;
    const sampleCount = hasAutoFittedRef.current ? 1 : Math.min(rowCount, INITIAL_AUTOFIT_SAMPLE_ROWS);
    invoke<string[][]>("get_rows", { tabId, start: 0, count: sampleCount })
      .then((rows) => {
        if (!rows || rows.length === 0) return;
        setRowsByIndex((prev) => {
          const next = new Map(prev);
          rows.forEach((row, i) => next.set(i, row));
          return next;
        });
        if (!hasAutoFittedRef.current) {
          applyInitialSampleMetrics(rows);
        }
        onError?.(null);
      })
      .catch((err) => {
        const msg = typeof err === "string" ? err : (err?.message || "Failed to load header row");
        onError?.(msg);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowCount, cacheGeneration]);

  function commitCell(rowIndex: number, colIndex: number, value: string) {
    invoke("set_cell", { tabId, row: rowIndex, col: colIndex, value }).then(() => {
      // Optimistic local update — get_rows already merges the overlay, but
      // we don't want the cell to flash back to the stale raw value while
      // waiting for a future refetch (this phase's Risk: overlay must be
      // visible everywhere a cell is read, including right after editing).
      setRowsByIndex((prev) => {
        const row = prev.get(rowIndex);
        if (!row) return prev;
        const next = new Map(prev);
        const updated = [...row];
        updated[colIndex] = value;
        next.set(rowIndex, updated);
        return next;
      });
      if (filterActive) {
        const nextEdits = new Set(filterEdits);
        nextEdits.add(`${rowIndex},${colIndex}`);
        onFilterEditsChange?.(nextEdits);
      }
      onDirtyChange?.(true);
    });
  }

  function handleOverflow(rowIndex: number) {
    const el = containerRef.current;
    if (!el) return;
    const offset = freezeHeader ? Math.max(0, rowIndex - 1) : rowIndex;
    const targetVirtual = offset * rowHeight;
    el.scrollTop = virtualToPhysicalScrollTop(targetVirtual, metrics);
  }

  function selectionBounds() {
    if (!selStart || !selEnd) return null;
    return {
      rowMin: Math.min(selStart.row, selEnd.row),
      rowMax: Math.max(selStart.row, selEnd.row),
      colMin: Math.min(selStart.col, selEnd.col),
      colMax: Math.max(selStart.col, selEnd.col),
    };
  }

  useEffect(() => {
    const b = selectionBounds();
    const colCount = rowsByIndex.get(0)?.length ?? 0;
    if (!b) {
      emitStats({
        totalCols: colCount,
        cursor: selEnd,
        selection: null,
      });
      return;
    }

    const selRows = b.rowMax - b.rowMin + 1;
    const selCols = b.colMax - b.colMin + 1;
    const totalCells = selRows * selCols;

    // Fast-path: check if selection is small and rows are cached in rowsByIndex
    let allCached = selRows <= 1000;
    if (allCached) {
      for (let r = b.rowMin; r <= b.rowMax; r++) {
        if (!rowsByIndex.has(r)) {
          allCached = false;
          break;
        }
      }
    }

    if (allCached) {
      let numericCount = 0;
      let sum = 0;
      for (let r = b.rowMin; r <= b.rowMax; r++) {
        const rowData = rowsByIndex.get(r);
        if (rowData) {
          for (let c = b.colMin; c <= b.colMax; c++) {
            const val = rowData[c];
            if (val !== undefined) {
              const trimmed = val.trim();
              if (trimmed !== "") {
                const clean = trimmed.includes(",") && !trimmed.includes(" ") ? trimmed.replace(/,/g, "") : trimmed;
                const num = Number(clean);
                if (!Number.isNaN(num) && Number.isFinite(num)) {
                  numericCount++;
                  sum += num;
                }
              }
            }
          }
        }
      }
      emitStats({
        totalCols: colCount,
        cursor: selEnd,
        selection: {
          rows: selRows,
          cols: selCols,
          cells: totalCells,
          numericCount,
          sum,
          loading: false,
        },
      });
      return;
    }

    // Uncached / large selection: immediately emit dimension info with loading=true
    emitStats({
      totalCols: colCount,
      cursor: selEnd,
      selection: {
        rows: selRows,
        cols: selCols,
        cells: totalCells,
        loading: true,
      },
    });

    const reqId = ++statsRequestId.current;
    const timer = window.setTimeout(() => {
      invoke<{
        selected_cells: number;
        selected_rows: number;
        selected_cols: number;
        numeric_count: number;
        sum: number;
      }>("get_selection_stats", {
        tabId,
        rowMin: b.rowMin,
        rowMax: b.rowMax,
        colMin: b.colMin,
        colMax: b.colMax,
      })
        .then((res) => {
          if (statsRequestId.current === reqId) {
            emitStats({
              totalCols: colCount,
              cursor: selEnd,
              selection: {
                rows: res.selected_rows,
                cols: res.selected_cols,
                cells: res.selected_cells,
                numericCount: res.numeric_count,
                sum: res.sum,
                loading: false,
              },
            });
          }
        })
        .catch(() => {
          if (statsRequestId.current === reqId) {
            emitStats({
              totalCols: colCount,
              cursor: selEnd,
              selection: {
                rows: selRows,
                cols: selCols,
                cells: totalCells,
                loading: false,
              },
            });
          }
        });
    }, 200);

    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selStart, selEnd, rowsByIndex, tabId]);

  function isSelected(row: number, col: number) {
    const b = selectionBounds();
    if (!b) return false;
    return row >= b.rowMin && row <= b.rowMax && col >= b.colMin && col <= b.colMax;
  }

  function getCellBackground(row: number, col: number, isFrozenCol: boolean): string | undefined {
    return computeCellBackground(isSelected(row, col), isFrozenCol);
  }

  function startSelect(row: number, col: number) {
    selectingRef.current = true;
    setSelStart({ row, col });
    setSelEnd({ row, col });
    containerRef.current?.focus();
  }

  function extendSelect(row: number, col: number) {
    if (selectingRef.current) setSelEnd({ row, col });
  }

  // Single entry point for "start editing this cell" — used by both Enter
  // (on whatever is currently selected) and a cell's own double-click, so
  // both paths agree on collapsing the selection the same way: an open edit
  // box replaces the multi-cell highlight with the single cell being typed
  // into, and becomes the new anchor for navigation once editing ends.
  function requestEdit(row: number, col: number) {
    if (sortActive) { onError?.("Clear sort to edit cells"); return; }
    setEditingCell({ row, col });
    setSelStart({ row, col });
    setSelEnd({ row, col });
  }

  function endEdit() {
    setEditingCell(null);
    // Deferred: focusing the container SYNCHRONOUSLY here (still inside the
    // textarea's own commit/cancel call) would blur the still-mounted
    // textarea, re-firing its onBlur=commit reentrantly before this call
    // even returns — a second, spurious onCommit. Waiting a tick lets
    // React unmount the textarea first, so there's nothing left to blur.
    window.setTimeout(() => containerRef.current?.focus(), 0);
  }

  // Applying an undo/redo can touch cells anywhere in the file (including
  // rows outside the currently cached window) — the simplest CORRECT thing
  // is to drop the local cache entirely and let the existing "missing rows"
  // fetch effect reload the visible window with fresh overlay-merged data,
  // rather than trying to patch the cache with exactly what changed.
  function invalidateCache() {
    setRowsByIndex(new Map());
    setCacheGeneration((g) => g + 1);
  }

  // Deleting/inserting rows can leave the current selection pointing past
  // the new end of the file (e.g. selecting the last row, then deleting
  // it) — clamp rather than leave a selection that renders nothing.
  function clampSelectionToRowCount(newRowCount: number) {
    if (newRowCount === 0) {
      setSelStart(null);
      setSelEnd(null);
      return;
    }
    const clamp = (p: CellPos | null) => (p && p.row >= newRowCount ? { ...p, row: newRowCount - 1 } : p);
    setSelStart((p) => clamp(p));
    setSelEnd((p) => clamp(p));
  }

  async function insertRow(at: number) {
    setContextMenu(null);
    const newCount = await invoke<number>("insert_row", { at, tabId });
    invalidateCache();
    onRowCountChange?.(newCount);
    onDirtyChange?.(true);
  }

  async function deleteRow(at: number) {
    setContextMenu(null);
    const newCount = await invoke<number>("delete_row", { at, tabId });
    invalidateCache();
    onRowCountChange?.(newCount);
    clampSelectionToRowCount(newCount);
    onDirtyChange?.(true);
  }

  function getColumnName(colIndex: number): string {
    if (freezeHeader && rowCount > 0) {
      const row0 = rowsByIndex.get(0);
      if (row0 && row0[colIndex] !== undefined && row0[colIndex] !== "") {
        return row0[colIndex];
      }
    }
    return `Column ${colIndex + 1}`;
  }

  function openFilterPopoverForCol(col: number, clientX: number, clientY: number, customName?: string) {
    const colName = customName ?? getColumnName(col);
    const safeX = Math.min(Math.max(10, clientX), Math.max(10, window.innerWidth - 340));
    const safeY = Math.min(Math.max(10, clientY), Math.max(10, window.innerHeight - 440));
    setActiveFilterPopover({
      col,
      colName,
      anchor: { x: safeX, y: safeY },
    });
  }

  async function handleApplyColumnFilter(filter: ColumnFilter) {
    try {
      const nextFilters = { ...(columnFilters ?? {}) };
      if (isColumnFilterActive(filter)) {
        nextFilters[filter.col] = filter;
      } else {
        delete nextFilters[filter.col];
      }
      const criteria = toBackendCriteria(nextFilters);
      const newCount = await invoke<number>("set_filters", {
        filters: criteria,
        tabId,
        freezeHeader,
      });
      invalidateCache();
      onColumnFiltersChange?.(nextFilters, newCount);
      setActiveFilterPopover(null);
    } catch (err) {
      onError?.(String(err));
    }
  }

  async function handleClearColumnFilter(col: number) {
    try {
      const nextFilters = { ...(columnFilters ?? {}) };
      delete nextFilters[col];
      const criteria = toBackendCriteria(nextFilters);
      const newCount = await invoke<number>("set_filters", {
        filters: criteria,
        tabId,
        freezeHeader,
      });
      invalidateCache();
      onColumnFiltersChange?.(nextFilters, newCount);
      setActiveFilterPopover(null);
    } catch (err) {
      onError?.(String(err));
    }
  }

  async function handleSortColumnFromPopover(col: number, descending: boolean) {
    try {
      const newCount = await invoke<number>("set_sort", {
        col,
        tabId,
        freezeHeader,
        descending,
      });
      invalidateCache();
      onSortChange(true, newCount);
      setActiveFilterPopover(null);
    } catch (err) {
      onError?.(String(err));
    }
  }

  async function sortByCol(col: number, descending: boolean = false) {
    setContextMenu(null);
    const newCount = await invoke<number>("set_sort", { col, tabId, freezeHeader, descending });
    invalidateCache();
    onSortChange(true, newCount);
  }

  async function clearSort() {
    setContextMenu(null);
    const newCount = await invoke<number>("clear_sort", { tabId });
    invalidateCache();
    onSortChange(false, newCount);
  }

  async function insertCol(at: number) {
    setContextMenu(null);
    await invoke("insert_col", { at, tabId });
    invalidateCache();
    onDirtyChange?.(true);
  }

  async function deleteCol(at: number) {
    setContextMenu(null);
    await invoke("delete_col", { at, tabId });
    invalidateCache();
    onDirtyChange?.(true);
  }

  function copySelection() {
    const b = selectionBounds();
    if (!b) return Promise.resolve();
    // Never read from `rowsByIndex` here — it only holds whatever the
    // virtualized viewport has scrolled through, which for a selection
    // that spans far beyond the visible window is nearly all of it: most
    // rows would silently copy as empty. Fetch fresh from the backend
    // instead (this also merges the overlay, same as every other read
    // path), chunked (see fetchRowsInChunks).
    const textPromise = (async () => {
      const totalRows = b.rowMax - b.rowMin + 1;
      const allRows = await fetchRowsInChunks(b.rowMin, totalRows, COPY_CHUNK_ROWS, (s, c) =>
        invoke<string[][]>("get_rows", { tabId, start: s, count: c }),
      );
      const lines: string[] = [];
      for (const row of allRows) {
        const cells: string[] = [];
        for (let c = b.colMin; c <= b.colMax; c++) {
          cells.push(row?.[c] ?? "");
        }
        lines.push(cells.join("\t"));
      }
      return new Blob([lines.join("\n")], { type: "text/plain" });
    })();
    // `navigator.clipboard.write` (NOT `.writeText`) MUST be called
    // synchronously, right here, with no `await` before it — clipboard
    // writes require a still-live "user activation" from the triggering
    // Cmd/Ctrl+C keydown, which expires while a large selection's chunked
    // fetch is still in flight. `writeText` needs the STRING up front (so
    // the old code only called it after every chunk resolved, well past
    // that window — "NotAllowedError: ... possibly because the user denied
    // permission" for any selection slow enough to fetch). Passing a
    // ClipboardItem whose value is a *pending* Blob promise is the
    // documented way to reserve the write against the CURRENT activation
    // while the actual content is still being prepared.
    return navigator.clipboard
      .write([new ClipboardItem({ "text/plain": textPromise })])
      .then(() => onError?.(null))
      .catch((err) => {
        onError?.(`Copy failed: ${err}`);
      });
  }

  async function pasteSelection() {
    if (sortActive) { onError?.("Clear sort to edit cells"); return; }
    const b = selectionBounds();
    if (!b) return;
    try {
      const text = await navigator.clipboard.readText();
      const grid = text.replace(/\r/g, "").split("\n").map((line) => line.split("\t"));
      const edits: [number, number, string][] = [];
      grid.forEach((line, ri) => {
        line.forEach((value, ci) => {
          edits.push([b.rowMin + ri, b.colMin + ci, value]);
        });
      });
      if (edits.length === 0) return;
      // Same reasoning as copySelection: a paste of hundreds of thousands
      // of cells in one set_cells_batch call is a single huge IPC payload
      // — chunk it so no single round trip is unreasonably large.
      for (let offset = 0; offset < edits.length; offset += COPY_CHUNK_ROWS) {
        const batch = edits.slice(offset, offset + COPY_CHUNK_ROWS);
        await invoke("set_cells_batch", { tabId, edits: batch });
      }
      onDirtyChange?.(true);
      if (filterActive) {
        const nextEdits = new Set(filterEdits);
        for (const [r, c] of edits) {
          nextEdits.add(`${r},${c}`);
        }
        onFilterEditsChange?.(nextEdits);
      }
      setRowsByIndex((prev) => {
        const next = new Map(prev);
        for (const [r, c, v] of edits) {
          const row = next.get(r);
          if (row) {
            const updated = [...row];
            updated[c] = v;
            next.set(r, updated);
          }
        }
        return next;
      });
      onError?.(null);
    } catch (err) {
      onError?.(`Paste failed: ${err}`);
    }
  }

  async function handleKeyDown(e: React.KeyboardEvent) {
    // A cell being edited, or an open popover/dialog (like ColumnFilterPopover
    // mounted inside this scroll container), owns the keyboard outright —
    // Cmd+A/V/C/Z, arrows, and Enter must stay in the dialog/field rather
    // than hijacking the grid underneath.
    if (
      editingCell ||
      activeFilterPopover ||
      shouldYieldShortcutToOverlay(e.target, hasOpenBlockingOverlay())
    ) {
      return;
    }

    const mod = e.metaKey || e.ctrlKey;
    const isArrow =
      e.key === "ArrowUp" || e.key === "ArrowDown" || e.key === "ArrowLeft" || e.key === "ArrowRight";

    // Arrow-key navigation (Excel-style) runs regardless of Cmd/Ctrl/Shift —
    // handled FIRST, before the `if (!mod) return` gate below, since plain
    // arrows and Shift+arrows carry no modifier at all.
    if (isArrow) {
      e.preventDefault();
      const anchor = selStart ?? { row: 0, col: 0 };
      const current = selEnd ?? { row: 0, col: 0 };
      const target = { ...current };
      if (mod) {
        // Cmd/Ctrl+Arrow — jump straight to the edge. When freezeHeader is
        // on, row 0 is pinned as a title row (always visible regardless of
        // scroll) — "jump to top" should land on the first row of actual
        // data below it (row 1), not re-select the title row itself. Same
        // target used for both the plain jump and Cmd+Shift+Up's extend
        // (computed once below, branched into collapse-vs-extend after).
        if (e.key === "ArrowUp") target.row = freezeHeader ? Math.min(1, Math.max(0, rowCount - 1)) : 0;
        else if (e.key === "ArrowDown") target.row = rowCount - 1;
        else if (e.key === "ArrowLeft") target.col = 0;
        else if (e.key === "ArrowRight") target.col = Math.max(0, colCount - 1);
      } else {
        // Plain Arrow — move one cell.
        if (e.key === "ArrowUp") target.row = Math.max(0, current.row - 1);
        else if (e.key === "ArrowDown") target.row = Math.min(rowCount - 1, current.row + 1);
        else if (e.key === "ArrowLeft") target.col = Math.max(0, current.col - 1);
        else if (e.key === "ArrowRight") target.col = Math.min(Math.max(0, colCount - 1), current.col + 1);
      }
      if (e.shiftKey) {
        // Shift(+Cmd/Ctrl)+Arrow — extend the selection: anchor stays put,
        // only the far corner moves.
        setSelStart(anchor);
        setSelEnd(target);
      } else {
        // Plain/Cmd+Arrow with no Shift — move the cursor: collapse the
        // selection to the single target cell.
        setSelStart(target);
        setSelEnd(target);
      }
      scrollCellIntoView(target.row, target.col);
      return;
    }

    if (e.key === "Enter" && !mod) {
      // Edit whatever the selection is currently anchored on — with a
      // multi-cell range selected, that's the last-selected cell (selEnd),
      // not the range's origin.
      e.preventDefault();
      const target = selEnd ?? selStart;
      if (target) requestEdit(target.row, target.col);
      return;
    }

    if (!mod) return;
    if (e.key === "c") {
      e.preventDefault();
      await copySelection();
    } else if (e.key === "v") {
      e.preventDefault();
      await pasteSelection();
    } else if (e.key === "z" && e.shiftKey) {
      e.preventDefault();
      const [, newRowCount] = await invoke<[boolean, number]>("redo", { tabId });
      invalidateCache();
      onRowCountChange?.(newRowCount);
      clampSelectionToRowCount(newRowCount);
    } else if (e.key === "z") {
      e.preventDefault();
      const [, newRowCount] = await invoke<[boolean, number]>("undo", { tabId });
      invalidateCache();
      onRowCountChange?.(newRowCount);
      clampSelectionToRowCount(newRowCount);
    } else if (e.key.toLowerCase() === "a") {
      e.preventDefault();
      selectAll();
      window.getSelection()?.removeAllRanges();
    }
  }

  const totalHeight = metrics.containerHeight;
  const colCount = rowsByIndex.get(0)?.length ?? 0;
  const chromeOffset = showGridChrome ? HEADER_HEIGHT : 0;
  const chromeBorder = showGridChrome
    ? { borderRight: "1px solid var(--border)", borderBottom: "1px solid var(--border)" }
    : {};
  const frozenRow = freezeHeader ? rowsByIndex.get(0) : undefined;

  function frozenLeft(ci: number): number {
    const leftCover = showGridChrome ? gutterWidth : 0;
    let left = leftCover;
    for (let c = 0; c < ci; c++) left += colWidths[c] ?? DEFAULT_COL_WIDTH;
    return left;
  }

  const bounds = selectionBounds();
  const isRow0Sel = Boolean(bounds && 0 >= bounds.rowMin && 0 <= bounds.rowMax);
  const row0Highlight = computeHeaderCellHighlight(isRow0Sel, "var(--header-bg)");
  const malformedRow0 = frozenRow !== undefined && colCount > 0 && frozenRow.length !== colCount;

  return (
    <div
      ref={containerRef}
      data-gigagrid-scroll
      tabIndex={0}
      onScroll={handleScroll}
      onKeyDown={handleKeyDown}
      style={{ overflow: "auto", height: "100%", position: "relative", outline: "none", userSelect: "none" }}
    >
      {showGridChrome && (
        <div
          style={{
            display: "flex",
            width: "fit-content",
            position: "sticky",
            top: 0,
            zIndex: 3,
            background: "var(--header-bg)",
          }}
        >
          <div
            onMouseDown={(e) => {
              e.preventDefault();
              selectAll();
            }}
            onDoubleClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              autoFitAllCols();
            }}
            title="Select all (Double-click to auto-fit all columns)"
            style={{
              position: "sticky",
              left: 0,
              zIndex: 4,
              flexShrink: 0,
              width: gutterWidth,
              minWidth: gutterWidth,
              maxWidth: gutterWidth,
              boxSizing: "border-box",
              height: HEADER_HEIGHT,
              background: "var(--header-bg)",
              cursor: "pointer",
              ...chromeBorder,
            }}
          />
          {Array.from({ length: colCount }, (_, c) => {
            const isColSel = Boolean(bounds && c >= bounds.colMin && c <= bounds.colMax);
            const baseBg = c < freezeCols ? "var(--bg)" : "var(--header-bg)";
            const highlight = computeHeaderCellHighlight(isColSel, baseBg);
            const isFiltered = Boolean(columnFilters && isColumnFilterActive(columnFilters[c]));
            return (
              <div
                key={c}
                onMouseDown={(e) => {
                  e.preventDefault();
                  if (e.shiftKey && selStart) {
                    setSelEnd({ row: rowCount - 1, col: c });
                  } else {
                    setSelStart({ row: 0, col: c });
                    setSelEnd({ row: rowCount - 1, col: c });
                  }
                  containerRef.current?.focus();
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setContextMenu({ x: e.clientX, y: e.clientY, kind: "col", index: c });
                }}
                style={{
                  position: "relative",
                  flexShrink: 0,
                  width: colWidths[c] ?? DEFAULT_COL_WIDTH,
                  height: HEADER_HEIGHT,
                  boxSizing: "border-box",
                  padding: "0 24px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                  background: highlight.background,
                  color: highlight.color,
                  fontWeight: highlight.fontWeight,
                  ...chromeBorder,
                  ...(c < freezeCols
                    ? {
                        position: "sticky" as const,
                        left: frozenLeft(c),
                        zIndex: 1,
                        background: highlight.background ?? "var(--bg)",
                        ...(c === freezeCols - 1 ? { borderRight: "2px solid var(--border)" } : {}),
                      }
                    : {}),
                }}
              >
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {c + 1}
                </span>
                <button
                  type="button"
                  className="col-filter-btn"
                  data-active={isFiltered}
                  title={isFiltered ? "Filter active on this column (click to edit)" : "Filter this column"}
                  aria-label={`Filter column ${c + 1}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                    openFilterPopoverForCol(c, rect.left, rect.bottom + 4);
                  }}
                  onMouseDown={(e) => e.stopPropagation()}
                  style={{
                    position: "absolute",
                    right: 4,
                    top: "50%",
                    transform: "translateY(-50%)",
                    background: isFiltered ? "var(--primary-subtle, rgba(57,108,216,0.15))" : "transparent",
                    border: isFiltered ? "1px solid var(--primary, #396cd8)" : "none",
                    borderRadius: 3,
                    cursor: "pointer",
                    padding: "1px 2px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: isFiltered ? "var(--primary, #396cd8)" : "inherit",
                    zIndex: 2,
                  }}
                >
                  <IconFilter size={12} />
                </button>
                <div
                  onMouseDown={(e) => startColResize(e, c)}
                  onDoubleClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    autoFitCol(c);
                  }}
                  style={{ position: "absolute", right: -3, top: 0, bottom: 0, width: 6, cursor: "col-resize", zIndex: 3 }}
                />
              </div>
            );
          })}
        </div>
      )}
      {freezeHeader && rowCount > 0 && (
        <div
          style={{
            position: "sticky",
            top: chromeOffset,
            zIndex: 3,
            display: "flex",
            width: "fit-content",
            height: HEADER_HEIGHT,
            background: "var(--header-bg)",
          }}
        >
          {showGridChrome && (
            <div
              onMouseDown={(e) => {
                e.preventDefault();
                if (e.shiftKey && selStart) {
                  setSelEnd({ row: 0, col: colCount - 1 });
                } else {
                  setSelStart({ row: 0, col: 0 });
                  setSelEnd({ row: 0, col: colCount - 1 });
                }
                containerRef.current?.focus();
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setContextMenu({ x: e.clientX, y: e.clientY, kind: "row", index: 0 });
              }}
              title={malformedRow0 ? `Expected ${colCount} columns, got ${frozenRow!.length}` : undefined}
              style={{
                position: "sticky",
                left: 0,
                zIndex: 4,
                flexShrink: 0,
                width: gutterWidth,
                minWidth: gutterWidth,
                maxWidth: gutterWidth,
                boxSizing: "border-box",
                background: row0Highlight.background ?? "var(--header-bg)",
                color: malformedRow0 ? "#e08800" : row0Highlight.color,
                fontWeight: row0Highlight.fontWeight,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
                ...chromeBorder,
              }}
            >
              1
            </div>
          )}
          {frozenRow ? (
            frozenRow.map((cell, ci) => {
              const isFiltered = Boolean(columnFilters && isColumnFilterActive(columnFilters[ci]));
              return (
                <div
                  key={ci}
                  onMouseDown={(e) => {
                    if ((e.target as HTMLElement).tagName === "TEXTAREA") return;
                    e.preventDefault();
                    if (e.shiftKey && selStart) {
                      setSelEnd({ row: 0, col: ci });
                    } else {
                      startSelect(0, ci);
                    }
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setContextMenu({ x: e.clientX, y: e.clientY, kind: "col", index: ci });
                  }}
                  onMouseEnter={() => extendSelect(0, ci)}
                  style={{
                    position: "relative",
                    flexShrink: 0,
                    boxSizing: "border-box",
                    width: colWidths[ci] ?? DEFAULT_COL_WIDTH,
                    background: getCellBackground(0, ci, ci < freezeCols),
                    ...chromeBorder,
                    ...(ci < freezeCols
                      ? {
                          position: "sticky" as const,
                          left: frozenLeft(ci),
                          zIndex: 1,
                          ...(ci === freezeCols - 1 ? { borderRight: "2px solid var(--border)" } : {}),
                        }
                      : {}),
                  }}
                >
                  <Cell
                    value={cell}
                    editing={editingCell?.row === 0 && editingCell?.col === ci}
                    onRequestEdit={() => requestEdit(0, ci)}
                    onCommit={(v) => commitCell(0, ci, v)}
                    onOverflow={() => handleOverflow(0)}
                    onEditEnd={endEdit}
                    isModified={Boolean(filterActive && filterEdits?.has(`0,${ci}`))}
                    align="center"
                    reserveFilterSpace={!showGridChrome}
                  />
                  {!showGridChrome && (
                    <button
                      type="button"
                      className="col-filter-btn"
                      data-active={isFiltered}
                      title={isFiltered ? "Filter active on this column (click to edit)" : "Filter this column"}
                      aria-label={`Filter column ${ci + 1}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                        openFilterPopoverForCol(ci, rect.left, rect.bottom + 4);
                      }}
                      onMouseDown={(e) => e.stopPropagation()}
                      style={{
                        position: "absolute",
                        right: 6,
                        top: 4,
                        background: isFiltered ? "var(--primary-subtle, rgba(57,108,216,0.15))" : "transparent",
                        border: isFiltered ? "1px solid var(--primary, #396cd8)" : "none",
                        borderRadius: 3,
                        cursor: "pointer",
                        padding: "1px 2px",
                        display: editingCell?.row === 0 && editingCell?.col === ci ? "none" : "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        color: isFiltered ? "var(--primary, #396cd8)" : "inherit",
                        zIndex: 2,
                      }}
                    >
                      <IconFilter size={12} />
                    </button>
                  )}
                  <div
                    onMouseDown={(e) => startColResize(e, ci)}
                    onDoubleClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      autoFitCol(ci);
                    }}
                    style={{
                      position: "absolute",
                      right: -3,
                      top: 0,
                      bottom: 0,
                      width: 6,
                      cursor: "col-resize",
                      zIndex: 2,
                      display: editingCell?.row === 0 && editingCell?.col === ci ? "none" : "block",
                    }}
                  />
                </div>
              );
            })
          ) : (
            <div style={{ padding: "0 6px", opacity: 0.4, display: "flex", alignItems: "center" }}>…</div>
          )}
        </div>
      )}
      <div style={{ height: totalHeight, position: "relative" }}>
        {Array.from({ length: range.count }, (_, i) => {
          const offset = range.start + i;
          const rowIndex = freezeHeader ? offset + 1 : offset;
          const row = rowsByIndex.get(rowIndex);
          const malformed = row !== undefined && colCount > 0 && row.length !== colCount;
          const domRowTop = computeDomRowTop(offset, rowHeight, scrollTop, virtualScrollTop, metrics.isScaled);
          const isRowSel = Boolean(bounds && rowIndex >= bounds.rowMin && rowIndex <= bounds.rowMax);
          const rowHighlight = computeHeaderCellHighlight(isRowSel, "var(--header-bg)");
          return (
            <div
              key={rowIndex}
              style={{
                position: "absolute",
                top: domRowTop,
                height: rowHeight,
                display: "flex",
                width: "fit-content",
                zIndex: editingCell?.row === rowIndex ? 5 : undefined,
              }}
            >
              {showGridChrome && (
                <div
                  onMouseDown={(e) => {
                    e.preventDefault();
                    if (e.shiftKey && selStart) {
                      setSelEnd({ row: rowIndex, col: colCount - 1 });
                    } else {
                      setSelStart({ row: rowIndex, col: 0 });
                      setSelEnd({ row: rowIndex, col: colCount - 1 });
                    }
                    containerRef.current?.focus();
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setContextMenu({ x: e.clientX, y: e.clientY, kind: "row", index: rowIndex });
                  }}
                  title={malformed ? `Expected ${colCount} columns, got ${row!.length}` : undefined}
                  style={{
                    position: "sticky",
                    left: 0,
                    zIndex: 2,
                    flexShrink: 0,
                    width: gutterWidth,
                    minWidth: gutterWidth,
                    maxWidth: gutterWidth,
                    boxSizing: "border-box",
                    padding: "0 4px",
                    overflow: "hidden",
                    whiteSpace: "nowrap",
                    textOverflow: "ellipsis",
                    background: rowHighlight.background ?? "var(--header-bg)",
                    color: malformed ? "#e08800" : rowHighlight.color,
                    fontWeight: rowHighlight.fontWeight,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                    ...chromeBorder,
                  }}
                >
                  {rowIndex + 1}
                  <div
                    onMouseDown={startRowResize}
                    style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 4, cursor: "row-resize" }}
                  />
                </div>
              )}
              {row
                ? row.map((cell, ci) => (
                    <div
                      key={ci}
                      onMouseDown={(e) => {
                        // A mousedown on this cell's own <textarea> while it's
                        // being edited (e.g. dragging its internal scrollbar
                        // thumb) still bubbles up to this wrapper — stealing
                        // focus back to the grid container here would blur the
                        // textarea and commit/close the edit mid-drag.
                        if ((e.target as HTMLElement).tagName === "TEXTAREA") return;
                        e.preventDefault();
                        if (e.shiftKey && selStart) {
                          setSelEnd({ row: rowIndex, col: ci });
                        } else {
                          startSelect(rowIndex, ci);
                        }
                      }}
                      onMouseEnter={() => extendSelect(rowIndex, ci)}
                      style={{
                        position: "relative",
                        flexShrink: 0,
                        boxSizing: "border-box",
                        width: colWidths[ci] ?? DEFAULT_COL_WIDTH,
                        background: getCellBackground(rowIndex, ci, ci < freezeCols),
                        ...chromeBorder,
                        ...(ci < freezeCols ? {
                          position: "sticky" as const,
                          left: frozenLeft(ci),
                          zIndex: 1,
                          ...(ci === freezeCols - 1 ? { borderRight: "2px solid var(--border)" } : {}),
                        } : {}),
                      }}
                    >
                      <Cell
                        value={cell}
                        editing={editingCell?.row === rowIndex && editingCell?.col === ci}
                        onRequestEdit={() => requestEdit(rowIndex, ci)}
                        onCommit={(v) => commitCell(rowIndex, ci, v)}
                        onOverflow={() => handleOverflow(rowIndex)}
                        onEditEnd={endEdit}
                        isModified={Boolean(filterActive && filterEdits?.has(`${rowIndex},${ci}`))}
                        align={colAlignments[ci] ?? "left"}
                      />
                    </div>
                  ))
                : <div style={{ padding: "0 6px", opacity: 0.4 }}>…</div>}
            </div>
          );
        })}
      </div>
      {contextMenu && (
        <div
          style={{
            position: "fixed",
            top: contextMenu.y,
            left: contextMenu.x,
            zIndex: 20,
            background: "var(--bg)",
            border: "1px solid var(--border)",
            borderRadius: 4,
            boxShadow: "0 2px 8px rgba(0,0,0,0.2)",
            padding: 4,
            display: "flex",
            flexDirection: "column",
            minWidth: 160,
          }}
        >
          {contextMenu.kind === "row" ? (
            <>
              <button disabled={viewActive} onClick={() => insertRow(contextMenu.index)}>Insert row above</button>
              <button disabled={viewActive} onClick={() => insertRow(contextMenu.index + 1)}>Insert row below</button>
              <button disabled={viewActive} onClick={() => deleteRow(contextMenu.index)}>Delete row</button>
            </>
          ) : (
            <>
              <button onClick={() => insertCol(contextMenu.index)}>Insert column left</button>
              <button onClick={() => insertCol(contextMenu.index + 1)}>Insert column right</button>
              <button onClick={() => deleteCol(contextMenu.index)}>Delete column</button>
              <button
                onClick={() => {
                  autoFitCol(contextMenu.index);
                  setContextMenu(null);
                }}
              >
                Auto-fit column width
              </button>
              <button
                onClick={() => {
                  autoFitAllCols();
                  setContextMenu(null);
                }}
              >
                Auto-fit all columns
              </button>
              <button
                onClick={(e) => {
                  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  const col = contextMenu.index;
                  setContextMenu(null);
                  openFilterPopoverForCol(col, rect.left, rect.bottom + 4);
                }}
              >
                Filter this column…
              </button>
              <button onClick={() => sortByCol(contextMenu.index, false)}>Sort A → Z</button>
              <button onClick={() => sortByCol(contextMenu.index, true)}>Sort Z → A</button>
              <button onClick={clearSort}>Clear sort</button>
              {contextMenu.index < freezeCols ? (
                <button
                  onClick={() => {
                    setContextMenu(null);
                    onFreezeColsChange(0);
                  }}
                >
                  Unfreeze columns
                </button>
              ) : (
                <button
                  disabled={frozenLeft(contextMenu.index) >= (containerRef.current?.clientWidth ?? 0) * 0.7}
                  title={
                    frozenLeft(contextMenu.index) >= (containerRef.current?.clientWidth ?? 0) * 0.7
                      ? "Too far from the left edge to freeze"
                      : undefined
                  }
                  onClick={() => {
                    setContextMenu(null);
                    onFreezeColsChange(contextMenu.index + 1);
                  }}
                >
                  Freeze columns up to here
                </button>
              )}
            </>
          )}
        </div>
      )}
      {activeFilterPopover && (
        <ColumnFilterPopover
          tabId={tabId}
          col={activeFilterPopover.col}
          colName={activeFilterPopover.colName}
          anchor={activeFilterPopover.anchor}
          currentFilter={columnFilters?.[activeFilterPopover.col]}
          onApply={handleApplyColumnFilter}
          onClear={() => handleClearColumnFilter(activeFilterPopover.col)}
          onSort={(descending) => handleSortColumnFromPopover(activeFilterPopover.col, descending)}
          onClose={() => setActiveFilterPopover(null)}
        />
      )}
    </div>
  );
});
