// frontend/src/components/boards/boardTypes.js — Constants and helpers for board canvas objects.

export const STICKY_COLORS = {
  yellow: { id: 'yellow', label: 'Yellow', bg: '#FEF08A', border: 'rgba(234,179,8,0.35)', text: '#1E293B' },
  mint: { id: 'mint', label: 'Mint', bg: '#BBF7D0', border: 'rgba(34,197,94,0.35)', text: '#064E3B' },
  sky: { id: 'sky', label: 'Sky', bg: '#BAE6FD', border: 'rgba(14,165,233,0.35)', text: '#0C4A6E' },
  pink: { id: 'pink', label: 'Pink', bg: '#FBCFE8', border: 'rgba(236,72,153,0.32)', text: '#831843' },
  lavender: { id: 'lavender', label: 'Lilac', bg: '#E9D5FF', border: 'rgba(168,85,247,0.32)', text: '#3B0764' },
  peach: { id: 'peach', label: 'Peach', bg: '#FED7AA', border: 'rgba(249,115,22,0.35)', text: '#7C2D12' },
};

export const STICKY_COLOR_ORDER = ['yellow', 'mint', 'sky', 'pink', 'lavender', 'peach'];

// ── Pencil ───────────────────────────────────────────────────────────────────
// Stroke appearance is stored per drawing item (strokeColor / strokeWidth / strokeStyle), so changing a
// setting only affects strokes drawn afterwards — existing drawings keep the values they were saved with.
// A free picker replaces the old preset palette: any CSS hex colour may be chosen.
export const DEFAULT_PEN_COLOR = '#18181B';

// Width is a free numeric value (px), not a small preset list. The bounds keep a stroke usable on the
// canvas: below 1px is invisible on high-DPI screens, above 40px overwhelms the grid.
export const MIN_PEN_WIDTH = 1;
export const MAX_PEN_WIDTH = 40;
export const DEFAULT_PEN_WIDTH = 3.5;
export const PEN_WIDTH_STEP = 0.5;

// Only the three SVG stroke styles the renderer already supports (dasharray / cap / join).
export const PEN_STYLES = {
  pen: { id: 'pen', label: 'ปากกาลูกลื่น', dasharray: '', linecap: 'round', linejoin: 'round' },
  // A marker lays down a visibly broader, softer band than a ballpoint at the same nominal width.
  marker: { id: 'marker', label: 'ปากกาเมจิก', dasharray: '', linecap: 'butt', linejoin: 'round', opacity: 0.72, widthFactor: 1.9 },
  highlighter: { id: 'highlighter', label: 'ไฮไลต์', dasharray: '', linecap: 'butt', linejoin: 'round', opacity: 0.36, widthFactor: 1.5 },
  pencil: { id: 'pencil', label: 'ดินสอ (เส้นประ)', dasharray: '6 4', linecap: 'round', linejoin: 'round' },
};
export const PEN_STYLE_ORDER = ['pen', 'marker', 'highlighter', 'pencil'];
export const DEFAULT_PEN_STYLE = 'pen';

// Falls back to the pen style for drawings saved before styles existed, so old strokes look unchanged.
export function resolvePenStyle(styleId) {
  return PEN_STYLES[styleId] || PEN_STYLES[DEFAULT_PEN_STYLE];
}

// Nearest representable width to what the user typed, clamped to the supported range. Non-numeric or
// empty input collapses to the default so a half-typed value can never reach the SVG renderer.
export function clampPenWidth(value) {
  if (value === '' || value === null || value === undefined) return DEFAULT_PEN_WIDTH;
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_PEN_WIDTH;
  return Math.min(MAX_PEN_WIDTH, Math.max(MIN_PEN_WIDTH, n));
}

// The width actually painted for a tip. Snapshot it onto each stroke when drawn, so a later change to
// the tip's rendering rules never restyles strokes that are already on the board.
export function penRenderWidth(styleId, width) {
  const w = clampPenWidth(width);
  const factor = resolvePenStyle(styleId).widthFactor || 1;
  return Math.round(w * factor * 10) / 10;
}

// Normalises a colour from the free picker to `#rrggbb`; invalid input falls back to the default.
export function normalizePenColor(value) {
  return /^#[0-9a-fA-F]{6}$/.test(String(value || '')) ? String(value).toLowerCase() : DEFAULT_PEN_COLOR;
}

// Dash geometry scales with the stroke width. A fixed `6 4` pattern disappears inside a 10px stroke
// (the gaps are narrower than the line itself, so the tip reads as solid); proportional dashes keep
// every thickness recognisably dashed. Deterministic from (style, width), so a stroke always renders
// exactly as it was drawn — no extra state to persist.
export function penDashArray(styleId, width) {
  const style = resolvePenStyle(styleId);
  if (!style.dasharray) return '';
  const w = clampPenWidth(width);
  const dash = Math.max(4, Math.round(w * 3));
  const gap = Math.max(2, Math.min(dash - 1, Math.round(w * 1.6)));
  return `${dash} ${gap}`;
}

// Keep a stroke a usable size on the canvas: a diagonal with no width/height still needs a box.
export const MIN_DRAWING_SIZE = 20;

export const TOOL_IDS = ['select', 'pan', 'sticky', 'group', 'comment', 'text', 'shapes', 'stickers', 'image', 'draw', 'frameworks', 'delete'];

export function defaultStickySize(wide = false) {
  return wide ? { width: 320, height: 170 } : { width: 200, height: 175 };
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
