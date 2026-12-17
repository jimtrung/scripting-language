import styles from './ArtistUI.module.css';
import type { StatusTone } from './ArtistUI';

/** Shared class names so pages can compose the same primitives (btn, table, controls). */
export const artistUi = styles;

/** Maps backend status strings (track / report / application) to semantic tones. */
export function statusTone(status?: string | null): StatusTone {
  const s = String(status || '').toLowerCase();
  if (['published', 'active', 'approved', 'resolved', 'public'].includes(s)) return 'success';
  if (['hidden', 'pending', 'under_review', 'in_review', 'open', 'flagged'].includes(s)) return 'warning';
  if (['removed', 'rejected', 'banned', 'taken_down', 'blocked'].includes(s)) return 'danger';
  if (['dismissed', 'closed'].includes(s)) return 'neutral';
  return 'neutral';
}


