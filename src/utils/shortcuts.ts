export const isMac =
  typeof navigator !== "undefined" &&
  /Mac|iPod|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

export interface ShortcutSpec {
  key: string;
  mod?: boolean;
  shift?: boolean;
  alt?: boolean;
}

export function formatShortcut(spec: ShortcutSpec, isMacPlatform = isMac): string {
  if (isMacPlatform) {
    let s = "";
    if (spec.alt) s += "⌥";
    if (spec.shift) s += "⇧";
    if (spec.mod) s += "⌘";
    s += spec.key.toUpperCase();
    return s;
  }
  const parts: string[] = [];
  if (spec.mod) parts.push("Ctrl");
  if (spec.alt) parts.push("Alt");
  if (spec.shift) parts.push("Shift");
  parts.push(spec.key.toUpperCase());
  return parts.join("+");
}

export const TOOLBAR_SHORTCUTS = {
  open: { key: "O", mod: true },
  recent: { key: "O", mod: true, shift: true },
  reload: { key: "R", mod: true },
  save: { key: "S", mod: true },
  search: { key: "F", mod: true },
  filter: { key: "F", mod: true, shift: true },
  goto: { key: "L", mod: true },
  gridLines: { key: "G", mod: true, alt: true },
  freezeHeader: { key: "H", mod: true, shift: true },
  theme: { key: "T", mod: true, shift: true },
  update: { key: "U", mod: true, shift: true },
  reapplyFilter: { key: "R", mod: true, shift: true },
} as const;

export function getToolbarShortcutLabel(
  action: keyof typeof TOOLBAR_SHORTCUTS,
  isMacPlatform = isMac,
): string {
  return formatShortcut(TOOLBAR_SHORTCUTS[action], isMacPlatform);
}

const OVERLAY_SELECTOR = ".column-filter-popover, [role='dialog']";

/**
 * Returns true when `target` is an interactive text/form control that owns
 * native editing shortcuts (Cmd/Ctrl+A, C, V, X, Z, arrows).
 */
export function isTextInputTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as Partial<HTMLElement>;
  const tag = typeof el.tagName === "string" ? el.tagName.toLowerCase() : "";
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  if (el.isContentEditable) return true;
  return false;
}

/**
 * Returns true when a grid/global shortcut must yield to an active form
 * control, popover, or modal dialog.
 */
export function shouldYieldShortcutToOverlay(
  target: EventTarget | null,
  hasBlockingOverlay: boolean,
): boolean {
  if (hasBlockingOverlay || isTextInputTarget(target)) return true;
  const el = target as Partial<HTMLElement> | null;
  if (el && typeof el.closest === "function") {
    return Boolean(el.closest(OVERLAY_SELECTOR));
  }
  return false;
}

/**
 * Returns true when a blocking popover or modal dialog is currently mounted.
 */
export function hasOpenBlockingOverlay(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(document.querySelector(OVERLAY_SELECTOR));
}
