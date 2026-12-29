export type CellAlign = "left" | "center" | "right";

const NUMERIC_RE = /^[+-]?(?:\d+(?:\.\d+)?|\d{1,3}(?:,\d{3})+(?:\.\d+)?)$/;

const DATE_TIME_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\d{4}-\d{2}-\d{2}$/, "ymd-dash"],
  [/^\d{4}\/\d{2}\/\d{2}$/, "ymd-slash"],
  [/^\d{2}\/\d{2}\/\d{4}$/, "dmy-slash"],
  [/^\d{2}-\d{2}-\d{4}$/, "dmy-dash"],
  [/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}$/, "ymd-dash-hm"],
  [/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/, "ymd-dash-hms"],
  [/^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/, "ymd-slash-hm"],
  [/^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2}$/, "ymd-slash-hms"],
  [/^\d{2}:\d{2}$/, "hm"],
  [/^\d{2}:\d{2}:\d{2}$/, "hms"],
];

const MIN_FIXED_CODE_LEN = 2;
const MAX_FIXED_CODE_LEN = 32;

/**
 * Returns true if `trimmed` is a numeric value suitable for right-alignment.
 * Excludes leading-zero identifiers (e.g. "0145", "00123") while keeping "0" and "0.25".
 */
export function isStrictNumericValue(trimmed: string): boolean {
  if (!NUMERIC_RE.test(trimmed)) return false;
  const unsigned =
    trimmed.startsWith("+") || trimmed.startsWith("-") ? trimmed.slice(1) : trimmed;
  const dotIdx = unsigned.indexOf(".");
  const intPart = (dotIdx >= 0 ? unsigned.slice(0, dotIdx) : unsigned).replace(/,/g, "");
  if (intPart.length > 1 && intPart.startsWith("0")) {
    return false;
  }
  return true;
}

/**
 * Returns a date/time format key if `trimmed` matches a fixed-width date/time format.
 */
export function detectDateTimeFormatKey(trimmed: string): string | null {
  for (const [pattern, key] of DATE_TIME_PATTERNS) {
    if (pattern.test(trimmed)) return key;
  }
  return null;
}

interface ColStats {
  nonEmptyCount: number;
  allNumeric: boolean;
  dateFormatKey: string | null | undefined;
  fixedLen: number | null;
  allFixedCode: boolean;
}

function createColStats(): ColStats {
  return {
    nonEmptyCount: 0,
    allNumeric: true,
    dateFormatKey: undefined,
    fixedLen: null,
    allFixedCode: true,
  };
}

function updateColStats(stats: ColStats, raw: string | undefined): void {
  if (raw === undefined) return;
  const trimmed = raw.trim();
  if (!trimmed) return;

  stats.nonEmptyCount++;

  if (stats.allNumeric && !isStrictNumericValue(trimmed)) {
    stats.allNumeric = false;
  }

  if (stats.dateFormatKey !== null) {
    const key = detectDateTimeFormatKey(trimmed);
    if (key === null) {
      stats.dateFormatKey = null;
    } else if (stats.dateFormatKey === undefined) {
      stats.dateFormatKey = key;
    } else if (stats.dateFormatKey !== key) {
      stats.dateFormatKey = null;
    }
  }

  if (stats.allFixedCode) {
    const len = trimmed.length;
    if (len < MIN_FIXED_CODE_LEN || len > MAX_FIXED_CODE_LEN || /\s/.test(trimmed)) {
      stats.allFixedCode = false;
    } else if (stats.fixedLen === null) {
      stats.fixedLen = len;
    } else if (stats.fixedLen !== len) {
      stats.allFixedCode = false;
    }
  }
}

function finalizeColAlignment(stats: ColStats): CellAlign {
  if (stats.nonEmptyCount === 0) return "left";
  if (stats.allNumeric) return "right";
  if (stats.dateFormatKey) return "center";
  if (stats.allFixedCode && stats.nonEmptyCount >= 2) return "center";
  return "left";
}

/**
 * Infers per-column text alignment from a bounded row sample in a single pass.
 * When `skipFirstRow` is true (frozen header mode), row 0 is excluded from data inference.
 */
export function computeAllColumnAlignments(
  rows: Iterable<string[] | undefined>,
  colCount: number,
  skipFirstRow: boolean,
): Record<number, CellAlign> {
  if (colCount <= 0) return {};
  const stats = Array.from({ length: colCount }, createColStats);
  let rowIdx = 0;

  for (const row of rows) {
    const isHeader = skipFirstRow && rowIdx === 0;
    rowIdx++;
    if (isHeader || !row) continue;

    const limit = Math.min(colCount, row.length);
    for (let c = 0; c < limit; c++) {
      const s = stats[c];
      if (!s.allNumeric && s.dateFormatKey === null && !s.allFixedCode) continue;
      updateColStats(s, row[c]);
    }
  }

  const result: Record<number, CellAlign> = {};
  for (let c = 0; c < colCount; c++) {
    result[c] = finalizeColAlignment(stats[c]);
  }
  return result;
}
