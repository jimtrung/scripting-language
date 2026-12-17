import { SetMetadata } from '@nestjs/common';

export const PERMISSIONS_METADATA_KEY = 'resonance:required_permissions';

/**
 * Centralized fine-grained permission catalog for Resonance RBAC.
 * Admin implicitly holds all permissions plus system/financial/infrastructure authority.
 * Moderator receives only explicitly granted moderation permissions (least-privilege defaults).
 */
export const PERMISSIONS = Object.freeze({
  // Dashboard
  DASHBOARD_MODERATION_READ: 'dashboard.moderation.read',

  // Users (Safety & Moderation — never delete, never password/email/secrets, never admin/mod)
  USERS_READ: 'users.read',
  USERS_VIOLATIONS_READ: 'users.violations.read',
  USERS_WARN: 'users.warn',
  USERS_SUSPEND: 'users.suspend',
  USERS_RESTORE: 'users.restore',

  // Tracks (Content Moderation — never permanent delete or storage deletion)
  TRACKS_READ: 'tracks.read',
  TRACKS_REVIEW: 'tracks.review',
  TRACKS_APPROVE: 'tracks.approve',
  TRACKS_REJECT: 'tracks.reject',
  TRACKS_REQUEST_CHANGES: 'tracks.request_changes',
  TRACKS_DISABLE: 'tracks.disable',
  TRACKS_RESTORE: 'tracks.restore',

  // Artists (Verification & Safety — never ownership transfer or permanent delete)
  ARTISTS_READ: 'artists.read',
  ARTISTS_VERIFICATION_READ: 'artists.verification.read',
  ARTISTS_VERIFICATION_APPROVE: 'artists.verification.approve',
  ARTISTS_VERIFICATION_REJECT: 'artists.verification.reject',

  // Playlists (Public Discovery Safety — never private playlists or permanent delete)
  PLAYLISTS_READ: 'playlists.read',
  PLAYLISTS_MODERATE: 'playlists.moderate',
  PLAYLISTS_HIDE: 'playlists.hide',
  PLAYLISTS_RESTORE: 'playlists.restore',

  // Reports
  REPORTS_READ: 'reports.read',
  REPORTS_REVIEW: 'reports.review',
  REPORTS_RESOLVE: 'reports.resolve',
  REPORTS_DISMISS: 'reports.dismiss',
  REPORTS_ESCALATE: 'reports.escalate',
  REPORTS_NOTES_CREATE: 'reports.notes.create',

  // Moderation Analytics & Personal Audit
  ANALYTICS_MODERATION_READ: 'analytics.moderation.read',
  AUDIT_MODERATION_READ: 'audit.moderation.read',
});

export const PERMISSION_CATALOG = Object.freeze([
  {
    code: PERMISSIONS.DASHBOARD_MODERATION_READ,
    group: 'Dashboard',
    label: 'View Moderation Dashboard',
    description: 'Access moderation overview KPIs, tasks, and pending review queues.',
    defaultForModerator: true,
  },
  {
    code: PERMISSIONS.USERS_READ,
    group: 'User Safety',
    label: 'View User Profiles',
    description: 'Search users and inspect public account & verification status.',
    defaultForModerator: true,
  },
  {
    code: PERMISSIONS.USERS_VIOLATIONS_READ,
    group: 'User Safety',
    label: 'View User Violations',
    description: 'Inspect user warning and suspension history.',
    defaultForModerator: true,
  },
  {
    code: PERMISSIONS.USERS_WARN,
    group: 'User Safety',
    label: 'Issue User Warnings',
    description: 'Issue policy warnings to listener and artist accounts.',
    defaultForModerator: true,
  },
  {
    code: PERMISSIONS.USERS_SUSPEND,
    group: 'User Safety',
    label: 'Suspend User Accounts',
    description: 'Temporarily suspend violating listener/artist accounts (never Admin/Moderator).',
    defaultForModerator: false,
  },
  {
    code: PERMISSIONS.USERS_RESTORE,
    group: 'User Safety',
    label: 'Restore Suspended Accounts',
    description: 'Lift temporary suspensions on listener/artist accounts.',
    defaultForModerator: false,
  },
  {
    code: PERMISSIONS.TRACKS_READ,
    group: 'Music Moderation',
    label: 'View Tracks for Review',
    description: 'Browse published, hidden, and pending tracks with audio preview.',
    defaultForModerator: true,
  },
  {
    code: PERMISSIONS.TRACKS_REVIEW,
    group: 'Music Moderation',
    label: 'Review Track Metadata',
    description: 'Inspect track metadata, artwork, reports, and moderation history.',
    defaultForModerator: true,
  },
  {
    code: PERMISSIONS.TRACKS_APPROVE,
    group: 'Music Moderation',
    label: 'Approve Tracks',
    description: 'Approve pending or reviewed tracks for publication.',
    defaultForModerator: true,
  },
  {
    code: PERMISSIONS.TRACKS_REJECT,
    group: 'Music Moderation',
    label: 'Reject Tracks',
    description: 'Reject tracks with a mandatory moderation reason.',
    defaultForModerator: true,
  },
  {
    code: PERMISSIONS.TRACKS_REQUEST_CHANGES,
    group: 'Music Moderation',
    label: 'Request Metadata Corrections',
    description: 'Ask artists to correct track metadata, credits, or artwork.',
    defaultForModerator: true,
  },
  {
    code: PERMISSIONS.TRACKS_DISABLE,
    group: 'Music Moderation',
    label: 'Temporarily Disable Tracks',
    description: 'Hide violating tracks from public playback without deleting storage objects.',
    defaultForModerator: true,
  },
  {
    code: PERMISSIONS.TRACKS_RESTORE,
    group: 'Music Moderation',
    label: 'Restore Disabled Tracks',
    description: 'Re-enable previously disabled tracks after verification.',
    defaultForModerator: false,
  },
  {
    code: PERMISSIONS.ARTISTS_READ,
    group: 'Artist Moderation',
    label: 'View Artist Profiles',
    description: 'Inspect artist profiles and content violation summaries.',
    defaultForModerator: true,
  },
  {
    code: PERMISSIONS.ARTISTS_VERIFICATION_READ,
    group: 'Artist Moderation',
    label: 'View Artist Applications',
    description: 'Inspect pending and reviewed artist verification applications.',
    defaultForModerator: true,
  },
  {
    code: PERMISSIONS.ARTISTS_VERIFICATION_APPROVE,
    group: 'Artist Moderation',
    label: 'Approve Artist Verification',
    description: 'Approve qualified listener applications to become verified artists.',
    defaultForModerator: true,
  },
  {
    code: PERMISSIONS.ARTISTS_VERIFICATION_REJECT,
    group: 'Artist Moderation',
    label: 'Reject Artist Verification',
    description: 'Reject artist applications with mandatory feedback notes.',
    defaultForModerator: true,
  },
  {
    code: PERMISSIONS.PLAYLISTS_READ,
    group: 'Playlist Moderation',
    label: 'View Public Playlists',
    description: 'Browse public and reported playlists (never private playlists).',
    defaultForModerator: true,
  },
  {
    code: PERMISSIONS.PLAYLISTS_MODERATE,
    group: 'Playlist Moderation',
    label: 'Moderate Playlists',
    description: 'Review reported public playlists and update moderation status.',
    defaultForModerator: true,
  },
  {
    code: PERMISSIONS.PLAYLISTS_HIDE,
    group: 'Playlist Moderation',
    label: 'Hide Public Playlists',
    description: 'Hide violating public playlists from discovery.',
    defaultForModerator: true,
  },
  {
    code: PERMISSIONS.PLAYLISTS_RESTORE,
    group: 'Playlist Moderation',
    label: 'Restore Public Playlists',
    description: 'Restore hidden public playlists back to active status.',
    defaultForModerator: false,
  },
  {
    code: PERMISSIONS.REPORTS_READ,
    group: 'Report Management',
    label: 'View Reports',
    description: 'View and filter submitted track and content reports.',
    defaultForModerator: true,
  },
  {
    code: PERMISSIONS.REPORTS_REVIEW,
    group: 'Report Management',
    label: 'Review & Assign Reports',
    description: 'Claim reports and transition them to Under Review.',
    defaultForModerator: true,
  },
  {
    code: PERMISSIONS.REPORTS_RESOLVE,
    group: 'Report Management',
    label: 'Resolve Reports',
    description: 'Mark reviewed reports as Resolved with summary.',
    defaultForModerator: true,
  },
  {
    code: PERMISSIONS.REPORTS_DISMISS,
    group: 'Report Management',
    label: 'Dismiss Reports',
    description: 'Dismiss duplicate or invalid reports.',
    defaultForModerator: true,
  },
  {
    code: PERMISSIONS.REPORTS_ESCALATE,
    group: 'Report Management',
    label: 'Escalate Reports to Admin',
    description: 'Escalate sensitive or legal/copyright cases to Administrators.',
    defaultForModerator: true,
  },
  {
    code: PERMISSIONS.REPORTS_NOTES_CREATE,
    group: 'Report Management',
    label: 'Add Internal Notes',
    description: 'Record internal-only moderation notes on reports.',
    defaultForModerator: true,
  },
  {
    code: PERMISSIONS.ANALYTICS_MODERATION_READ,
    group: 'Activity',
    label: 'View Moderation Analytics',
    description: 'Inspect moderation queue volume and resolution-time analytics.',
    defaultForModerator: true,
  },
  {
    code: PERMISSIONS.AUDIT_MODERATION_READ,
    group: 'Activity',
    label: 'View Own Moderation History',
    description: 'View personal read-only moderation audit log.',
    defaultForModerator: true,
  },
]);

export const ALL_PERMISSION_CODES = Object.freeze(
  PERMISSION_CATALOG.map((p) => p.code),
);

export const VALID_PERMISSION_SET = new Set(ALL_PERMISSION_CODES);

export const DEFAULT_MODERATOR_PERMISSIONS = Object.freeze(
  PERMISSION_CATALOG.filter((p) => p.defaultForModerator).map((p) => p.code),
);

/**
 * Reusable NestJS decorator to declare required fine-grained permissions on routes.
 */
export function RequirePermissions(...permissions) {
  return SetMetadata(PERMISSIONS_METADATA_KEY, permissions);
}
