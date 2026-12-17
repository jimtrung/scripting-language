/**
 * Centralized Resonance Design System color references.
 * Mirrors CSS custom properties in src/index.css so JS/TS consumers
 * (charts, canvas, dynamic styles) stay 100% in sync with CSS tokens.
 */

export const Colors = {
  primary: 'var(--accent-primary)',
  primaryHover: 'var(--accent-hover)',
  primaryInk: 'var(--accent-ink)',
  secondary: 'var(--accent-2)',
  success: 'var(--status-success)',
  warning: 'var(--status-warning)',
  danger: 'var(--status-error)',
  info: 'var(--status-info)',
  purple: 'var(--status-purple)',

  charts: [
    'var(--chart-1)',
    'var(--chart-2)',
    'var(--chart-3)',
    'var(--chart-4)',
    'var(--chart-5)',
    'var(--chart-6)',
  ] as const,

  dark: {
    text: '#F4F1EA',
    subtext: '#C9C7C2',
    muted: '#9A9AA5',
    title: '#F4F1EA',
    background: '#0B0B0D',
    navBackground: '#131316',
    uiBackground: '#1A1A20',
    inputBackground: '#1A1A20',
    border: 'rgba(244, 241, 234, 0.08)',
    borderStrong: 'rgba(244, 241, 234, 0.18)',
    cardBackground: '#17171C',
    elevated: '#17171C',
  },
  light: {
    text: '#141416',
    subtext: '#3B3B40',
    muted: '#57575F',
    title: '#141416',
    background: '#F3F1EA',
    navBackground: '#FAF8F2',
    uiBackground: '#EDEAE0',
    inputBackground: '#EDEAE0',
    border: 'rgba(20, 20, 22, 0.10)',
    borderStrong: 'rgba(20, 20, 22, 0.22)',
    cardBackground: '#FFFDF7',
    elevated: '#FFFDF7',
  },
} as const;
