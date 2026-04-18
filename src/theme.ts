/**
 * Dark-mode palette. Designed for dark terminal backgrounds (#0e0e12 → #1e1e2e).
 * Named ANSI colors would work almost anywhere, but we reach for hex where the
 * named versions aren't rich enough on modern truecolor terminals.
 */
export const theme = {
  // Structural
  title: '#7dd3fc', // cyan-300 — primary brand/accent
  muted: '#6b7280', // gray-500 — dim labels, separators
  border: '#374151', // gray-700 — subtle boxes
  body: '#e5e7eb', // gray-200 — default fg override (don't force this; let terminal decide)

  // Selection
  selectionBg: '#1e3a8a', // blue-900 — selected row background
  selectionFg: '#f8fafc', // slate-50 — bright white on selection

  // Column accents
  port: '#7dd3fc', // cyan-300
  project: '#c4b5fd', // violet-300
  mark: '#fbbf24', // amber-400
  dimLabel: '#6b7280',

  // Status
  success: '#86efac', // green-300
  error: '#fca5a5', // red-300
  danger: '#f87171', // red-400 — force-kill
  info: '#93c5fd', // blue-300
  warn: '#fde68a', // amber-200

  // Keybind labels
  keyCap: '#fde68a', // amber-200
} as const;
