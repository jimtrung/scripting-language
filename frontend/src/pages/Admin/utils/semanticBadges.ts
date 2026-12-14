export type SemanticBadgeTone =
  | 'success'
  | 'info'
  | 'warning'
  | 'danger'
  | 'purple'
  | 'accent'
  | 'neutral';

export function getAuditActionBadgeTone(action: string | null | undefined): SemanticBadgeTone {
  const a = String(action || '').toUpperCase();
  if (
    a.includes('DELETE') ||
    a.includes('REMOVE') ||
    a.includes('REJECT') ||
    a.includes('REVOKE') ||
    a.includes('SUSPEND') ||
    a.includes('BAN') ||
    a.includes('FAIL') ||
    a.includes('REFUND')
  ) {
    return 'danger';
  }
  if (
    a.includes('CREATE') ||
    a.includes('APPROVE') ||
    a.includes('VERIFY') ||
    a.includes('ACTIVATE') ||
    a.includes('PUBLISH') ||
    a.includes('RESTORE') ||
    a.includes('RECONCILE')
  ) {
    return 'success';
  }
  if (
    a.includes('HIDE') ||
    a.includes('FLAG') ||
    a.includes('REPORT') ||
    a.includes('CANCEL') ||
    a.includes('EXPIRE') ||
    a.includes('WARN') ||
    a.includes('PENDING')
  ) {
    return 'warning';
  }
  if (
    a.includes('UPDATE') ||
    a.includes('EDIT') ||
    a.includes('CHANGE') ||
    a.includes('MODIFY') ||
    a.includes('ROLE') ||
    a.includes('ASSIGN') ||
    a.includes('BACKUP')
  ) {
    return 'info';
  }
  return 'neutral';
}

export function getRoleBadgeTone(role: string | null | undefined): SemanticBadgeTone {
  switch (String(role || '').toLowerCase()) {
    case 'admin':
      return 'purple';
    case 'moderator':
      return 'info';
    case 'artist':
      return 'accent';
    default:
      return 'neutral';
  }
}

export function getStatusBadgeTone(status: string | null | undefined): SemanticBadgeTone {
  const s = String(status || '').toLowerCase().trim();
  if (
    s === 'active' ||
    s === 'published' ||
    s === 'approved' ||
    s === 'succeeded' ||
    s === 'verified' ||
    s === 'completed' ||
    s === 'public'
  ) {
    return 'success';
  }
  if (s === 'processing' || s === 'in_progress') {
    return 'info';
  }
  if (
    s === 'pending' ||
    s === 'hidden' ||
    s === 'reported' ||
    s === 'cancelled' ||
    s === 'private' ||
    s === 'partiallyrefunded' ||
    s === 'pastdue'
  ) {
    return 'warning';
  }
  if (
    s === 'removed' ||
    s === 'rejected' ||
    s === 'failed' ||
    s === 'expired' ||
    s === 'suspended' ||
    s === 'refunded' ||
    s === 'disabled' ||
    s === 'pruned'
  ) {
    return 'danger';
  }
  return 'neutral';
}

export function getTargetTypeBadgeTone(type: string | null | undefined): SemanticBadgeTone {
  switch (String(type || '').toLowerCase()) {
    case 'track':
      return 'accent';
    case 'playlist':
      return 'info';
    case 'artist':
      return 'purple';
    case 'user':
      return 'warning';
    default:
      return 'neutral';
  }
}

export function badgeClassForTone(
  styles: Record<string, string>,
  tone: SemanticBadgeTone,
): string {
  switch (tone) {
    case 'success':
      return `${styles.badge} ${styles.badgeSuccess}`;
    case 'info':
      return `${styles.badge} ${styles.badgeInfo}`;
    case 'warning':
      return `${styles.badge} ${styles.badgeWarn}`;
    case 'danger':
      return `${styles.badge} ${styles.badgeDanger}`;
    case 'purple':
      return `${styles.badge} ${styles.badgePurple}`;
    case 'accent':
      return `${styles.badge} ${styles.badgeAccent}`;
    default:
      return styles.badge;
  }
}
