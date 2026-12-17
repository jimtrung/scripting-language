import {
  Injectable,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Op, isUuid, withOrmTransaction } from '../database/orm';
import {
  User,
  Profile,
  Artist,
  Track,
  MusicReport,
  MusicReportAction,
  TrackModeration,
  ArtistNotification,
  AdminAuditLog,
} from '../database/models';

export const REPORT_CATEGORIES = Object.freeze([
  'COPYRIGHT_INFRINGEMENT',
  'UNAUTHORIZED_UPLOAD',
  'INCORRECT_ARTIST_ATTRIBUTION',
  'INCORRECT_METADATA',
  'DUPLICATE_TRACK',
  'BROKEN_AUDIO',
  'INAPPROPRIATE_CONTENT',
  'SPAM_MISLEADING',
  'OTHER',
]);

export const REPORT_STATUSES = Object.freeze([
  'PENDING',
  'UNDER_REVIEW',
  'RESOLVED',
  'REJECTED',
  'DISMISSED',
]);

const OPEN_REPORT_STATUSES = ['PENDING', 'UNDER_REVIEW'];
const COPYRIGHT_CATEGORIES = new Set([
  'COPYRIGHT_INFRINGEMENT',
  'UNAUTHORIZED_UPLOAD',
]);

const MAX_DESCRIPTION_LENGTH = 2000;
const MAX_NOTE_LENGTH = 2000;

function sanitizeText(raw, { maxLength = MAX_DESCRIPTION_LENGTH, required = false } = {}) {
  if (raw === undefined || raw === null) {
    if (required) throw new BadRequestException('Text value is required');
    return '';
  }
  if (typeof raw !== 'string') {
    throw new BadRequestException('Text value must be a string');
  }
  const cleaned = raw
    .replace(/\0/g, '')
    .replace(/[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/<\s*script[^>]*>[\s\S]*?<\s*\/\s*script\s*>/gi, '')
    .replace(/<\/?[a-z][^>]*>/gi, (m) => m.replace(/</g, '&lt;').replace(/>/g, '&gt;'))
    .trim();

  if (required && !cleaned) {
    throw new BadRequestException('Required field cannot be empty');
  }
  if (cleaned.length > maxLength) {
    throw new BadRequestException(`Text exceeds maximum length of ${maxLength} characters`);
  }
  return cleaned;
}

function normalizeRightsClaimInfo(category, raw) {
  if (!COPYRIGHT_CATEGORIES.has(category)) {
    return {};
  }
  const src = raw && typeof raw === 'object' ? raw : {};
  const relationship = sanitizeText(src.relationship || '', { maxLength: 160 });
  const originalWorkRef = sanitizeText(src.originalWorkRef || src.original_work_ref || '', {
    maxLength: 500,
  });
  const statement = sanitizeText(src.statement || '', { maxLength: 1000 });

  if (!relationship && !originalWorkRef && !statement) {
    throw new BadRequestException(
      'Please provide rights ownership or authorization details for copyright-related reports',
    );
  }

  return {
    relationship,
    originalWorkRef,
    statement,
  };
}

function formatTrackSummary(track) {
  if (!track) return null;
  const plain = typeof track.get === 'function' ? track.get({ plain: true }) : track;
  return {
    id: plain.id,
    title: plain.title,
    status: plain.status || 'published',
    coverUrl: plain.cover_url || null,
    duration: Number(plain.duration || 0),
    artistId: plain.artist_id,
    artistName: plain.artist?.name || 'Unknown Artist',
    moderationStatus: plain.moderation?.moderation_status || (plain.status === 'hidden' ? 'DISABLED' : plain.status === 'removed' ? 'REMOVED' : 'ACTIVE'),
  };
}

@Injectable()
export class ReportingService {
  /**
   * Submit a new track report. Never automatically disables or removes the track.
   */
  async submitReport(reporterId, trackId, payload = {}) {
    if (!isUuid(trackId)) {
      throw new NotFoundException('Track not found');
    }

    const track = await Track.findByPk(trackId, {
      include: [{ model: Artist, as: 'artist', attributes: ['id', 'user_id', 'name'] }],
    });
    if (!track) {
      throw new NotFoundException('Track not found');
    }

    const category = String(payload.category || '').trim().toUpperCase();
    if (!REPORT_CATEGORIES.includes(category)) {
      throw new BadRequestException(
        `Invalid report category. Must be one of: ${REPORT_CATEGORIES.join(', ')}`,
      );
    }

    const description = sanitizeText(payload.description ?? '', {
      required: category === 'OTHER',
    });
    const rightsClaimInfo = normalizeRightsClaimInfo(
      category,
      payload.rightsClaimInfo || payload.rights_claim_info,
    );

    // Prevent duplicate active report spam from the same user on the same track
    const existingOpen = await MusicReport.findOne({
      where: {
        track_id: trackId,
        reporter_id: reporterId,
        status: { [Op.in]: OPEN_REPORT_STATUSES },
      },
      attributes: ['id', 'status'],
    });
    if (existingOpen) {
      throw new ConflictException(
        'You already have an active report for this track under review',
      );
    }

    const created = await MusicReport.create({
      track_id: trackId,
      reporter_id: reporterId, // Always derived from authenticated JWT session
      category,
      description,
      rights_claim_info: rightsClaimInfo,
      status: 'PENDING',
    });

    return {
      id: created.id,
      trackId: created.track_id,
      category: created.category,
      description: created.description,
      rightsClaimInfo: created.rights_claim_info,
      status: created.status,
      createdAt: created.created_at,
      message: 'Thank you. Your report has been submitted for moderation review.',
    };
  }

  /**
   * List reports submitted by the authenticated user (never exposes internal admin notes).
   */
  async listUserReports(userId) {
    const rows = await MusicReport.findAll({
      where: { reporter_id: userId },
      include: [
        {
          model: Track,
          as: 'track',
          attributes: ['id', 'title', 'cover_url', 'status', 'duration', 'artist_id'],
          include: [{ model: Artist, as: 'artist', attributes: ['id', 'name'] }],
        },
      ],
      order: [['created_at', 'DESC']],
      limit: 100,
    });

    return {
      reports: rows.map((r) => {
        const plain = typeof r.get === 'function' ? r.get({ plain: true }) : r;
        return {
          id: plain.id,
          trackId: plain.track_id,
          track: formatTrackSummary(plain.track),
          category: plain.category,
          description: plain.description,
          status: plain.status,
          resolutionSummary: plain.resolution_summary || null,
          resolvedAt: plain.resolved_at || null,
          createdAt: plain.created_at,
          updatedAt: plain.updated_at,
        };
      }),
    };
  }

  /**
   * Admin analytics overview for Music Reports dashboard.
   */
  async getAdminAnalytics() {
    const allReports = await MusicReport.findAll({
      attributes: ['id', 'status', 'category', 'created_at'],
      order: [['created_at', 'DESC']],
    });

    const byStatus = {
      PENDING: 0,
      UNDER_REVIEW: 0,
      RESOLVED: 0,
      REJECTED: 0,
      DISMISSED: 0,
    };
    const byCategory = {};
    for (const cat of REPORT_CATEGORIES) byCategory[cat] = 0;

    for (const r of allReports) {
      if (byStatus[r.status] !== undefined) byStatus[r.status] += 1;
      if (byCategory[r.category] !== undefined) byCategory[r.category] += 1;
    }

    const recentRows = await MusicReport.findAll({
      include: [
        {
          model: Track,
          as: 'track',
          attributes: ['id', 'title', 'cover_url', 'status', 'artist_id'],
          include: [{ model: Artist, as: 'artist', attributes: ['id', 'name'] }],
        },
        {
          model: User,
          as: 'reporter',
          attributes: ['id', 'username'],
        },
      ],
      order: [['created_at', 'DESC']],
      limit: 8,
    });

    return {
      total: allReports.length,
      pending: byStatus.PENDING,
      underReview: byStatus.UNDER_REVIEW,
      resolved: byStatus.RESOLVED,
      rejected: byStatus.REJECTED,
      dismissed: byStatus.DISMISSED,
      byStatus,
      byCategory,
      recentReports: recentRows.map((r) => {
        const plain = typeof r.get === 'function' ? r.get({ plain: true }) : r;
        return {
          id: plain.id,
          trackId: plain.track_id,
          track: formatTrackSummary(plain.track),
          reporter: plain.reporter
            ? { id: plain.reporter.id, username: plain.reporter.username }
            : null,
          category: plain.category,
          status: plain.status,
          createdAt: plain.created_at,
        };
      }),
    };
  }

  /**
   * Admin paginated & filtered report list.
   */
  async listAdminReports(query = {}) {
    const where = {};
    if (query.status && REPORT_STATUSES.includes(String(query.status).toUpperCase())) {
      where.status = String(query.status).toUpperCase();
    }
    if (query.category && REPORT_CATEGORIES.includes(String(query.category).toUpperCase())) {
      where.category = String(query.category).toUpperCase();
    }
    if (query.dateFrom || query.dateTo) {
      where.created_at = {};
      if (query.dateFrom && !Number.isNaN(Date.parse(query.dateFrom))) {
        where.created_at[Op.gte] = new Date(query.dateFrom);
      }
      if (query.dateTo && !Number.isNaN(Date.parse(query.dateTo))) {
        const end = new Date(query.dateTo);
        end.setHours(23, 59, 59, 999);
        where.created_at[Op.lte] = end;
      }
    }

    const sortDir = String(query.sort || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
    const limit = Math.min(Math.max(Number.parseInt(query.limit, 10) || 25, 1), 100);
    const page = Math.max(Number.parseInt(query.page, 10) || 1, 1);

    const rows = await MusicReport.findAll({
      where,
      include: [
        {
          model: Track,
          as: 'track',
          attributes: ['id', 'title', 'cover_url', 'status', 'duration', 'artist_id'],
          include: [
            { model: Artist, as: 'artist', attributes: ['id', 'name', 'user_id'] },
            { model: TrackModeration, as: 'moderation', required: false },
          ],
        },
        {
          model: User,
          as: 'reporter',
          attributes: ['id', 'username', 'role'],
          include: [{ model: Profile, as: 'profile', attributes: ['name'] }],
        },
      ],
      order: [['created_at', sortDir]],
    });

    const searchTerm = String(query.search || '').trim().toLowerCase();
    const filtered = searchTerm
      ? rows.filter((r) => {
          const plain = typeof r.get === 'function' ? r.get({ plain: true }) : r;
          const title = (plain.track?.title || '').toLowerCase();
          const artistName = (plain.track?.artist?.name || '').toLowerCase();
          const reporter = (plain.reporter?.username || '').toLowerCase();
          return (
            title.includes(searchTerm) ||
            artistName.includes(searchTerm) ||
            reporter.includes(searchTerm)
          );
        })
      : rows;

    const total = filtered.length;
    const paged = filtered.slice((page - 1) * limit, page * limit);

    return {
      reports: paged.map((r) => {
        const plain = typeof r.get === 'function' ? r.get({ plain: true }) : r;
        return {
          id: plain.id,
          trackId: plain.track_id,
          track: formatTrackSummary(plain.track),
          reporter: plain.reporter
            ? {
                id: plain.reporter.id,
                username: plain.reporter.username,
                name: plain.reporter.profile?.name || plain.reporter.username,
                role: plain.reporter.role,
              }
            : null,
          category: plain.category,
          description: plain.description,
          rightsClaimInfo: plain.rights_claim_info || {},
          status: plain.status,
          resolutionSummary: plain.resolution_summary || null,
          resolvedAt: plain.resolved_at || null,
          createdAt: plain.created_at,
          updatedAt: plain.updated_at,
        };
      }),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  /**
   * Admin full report detail including moderation actions history & internal notes.
   */
  async getAdminReportDetail(reportId) {
    if (!isUuid(reportId)) {
      throw new NotFoundException('Report not found');
    }

    const report = await MusicReport.findByPk(reportId, {
      include: [
        {
          model: Track,
          as: 'track',
          attributes: ['id', 'title', 'cover_url', 'audio_url', 'status', 'duration', 'artist_id'],
          include: [
            { model: Artist, as: 'artist', attributes: ['id', 'name', 'user_id'] },
            { model: TrackModeration, as: 'moderation', required: false },
          ],
        },
        {
          model: User,
          as: 'reporter',
          attributes: ['id', 'username', 'role'],
          include: [{ model: Profile, as: 'profile', attributes: ['name'] }],
        },
        {
          model: MusicReportAction,
          as: 'actions',
          include: [{ model: User, as: 'admin', attributes: ['id', 'username', 'role'] }],
          order: [['created_at', 'DESC']],
        },
      ],
    });

    if (!report) {
      throw new NotFoundException('Report not found');
    }

    const plain = typeof report.get === 'function' ? report.get({ plain: true }) : report;
    const relatedCount = await MusicReport.count({
      where: { track_id: plain.track_id },
    });

    const sortedActions = [...(plain.actions || [])].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    );

    return {
      id: plain.id,
      trackId: plain.track_id,
      track: formatTrackSummary(plain.track),
      relatedReportCount: relatedCount,
      reporter: plain.reporter
        ? {
            id: plain.reporter.id,
            username: plain.reporter.username,
            name: plain.reporter.profile?.name || plain.reporter.username,
            role: plain.reporter.role,
          }
        : null,
      category: plain.category,
      description: plain.description,
      rightsClaimInfo: plain.rights_claim_info || {},
      status: plain.status,
      resolutionSummary: plain.resolution_summary || null,
      resolvedAt: plain.resolved_at || null,
      resolvedBy: plain.resolved_by || null,
      createdAt: plain.created_at,
      updatedAt: plain.updated_at,
      actions: sortedActions.map((a) => ({
        id: a.id,
        actionType: a.action_type,
        previousStatus: a.previous_status,
        newStatus: a.new_status,
        internalNote: a.internal_note,
        artistMessage: a.artist_message,
        admin: a.admin
          ? { id: a.admin.id, username: a.admin.username, role: a.admin.role }
          : null,
        createdAt: a.created_at,
      })),
    };
  }

  /**
   * Admin status update with audit log and optional artist notification.
   */
  async updateReportStatus(adminActor, reportId, payload = {}, ipAddress = null) {
    if (!isUuid(reportId)) throw new NotFoundException('Report not found');

    const newStatus = String(payload.status || '').trim().toUpperCase();
    if (!REPORT_STATUSES.includes(newStatus)) {
      throw new BadRequestException(`Invalid status. Allowed: ${REPORT_STATUSES.join(', ')}`);
    }

    const internalNote = sanitizeText(payload.internalNote || payload.note || '', {
      maxLength: MAX_NOTE_LENGTH,
    });
    const resolutionSummary = sanitizeText(payload.resolutionSummary || '', {
      maxLength: MAX_NOTE_LENGTH,
    });
    const notifyArtist = Boolean(payload.notifyArtist);
    const artistMessage = sanitizeText(payload.artistMessage || '', {
      maxLength: MAX_NOTE_LENGTH,
    });

    return withOrmTransaction(async (transaction) => {
      const report = await MusicReport.findByPk(reportId, {
        include: [
          {
            model: Track,
            as: 'track',
            include: [{ model: Artist, as: 'artist', attributes: ['id', 'user_id', 'name'] }],
          },
        ],
        transaction,
      });
      if (!report) throw new NotFoundException('Report not found');

      const previousStatus = report.status;
      const isFinal = ['RESOLVED', 'REJECTED', 'DISMISSED'].includes(newStatus);

      await report.update(
        {
          status: newStatus,
          ...(resolutionSummary ? { resolution_summary: resolutionSummary } : {}),
          ...(isFinal ? { resolved_at: new Date(), resolved_by: adminActor.userId } : {}),
        },
        { transaction },
      );

      await MusicReportAction.create(
        {
          report_id: report.id,
          admin_id: adminActor.userId,
          action_type: 'STATUS_CHANGE',
          previous_status: previousStatus,
          new_status: newStatus,
          internal_note: internalNote || null,
          artist_message: artistMessage || null,
        },
        { transaction },
      );

      await AdminAuditLog.create(
        {
          actor_id: adminActor.userId,
          actor_role: adminActor.role || 'admin',
          action: 'MUSIC_REPORT_STATUS_UPDATED',
          target_type: 'music_report',
          target_id: report.id,
          details_json: {
            trackId: report.track_id,
            previousStatus,
            newStatus,
          },
          ip_address: ipAddress,
        },
        { transaction },
      );

      if (
        report.track?.artist &&
        (notifyArtist || newStatus === 'UNDER_REVIEW' || isFinal)
      ) {
        const notifType =
          newStatus === 'UNDER_REVIEW' ? 'REPORT_ATTENTION' : 'DECISION_FINALIZED';
        const defaultMsg =
          newStatus === 'UNDER_REVIEW'
            ? `Your track "${report.track.title}" is currently under moderation review (${report.category.replace(/_/g, ' ').toLowerCase()}).`
            : `Moderation review for your track "${report.track.title}" has concluded with status: ${newStatus}.`;

        await ArtistNotification.create(
          {
            artist_id: report.track.artist.id,
            user_id: report.track.artist.user_id || null,
            track_id: report.track.id,
            report_id: report.id,
            notification_type: notifType,
            title:
              newStatus === 'UNDER_REVIEW'
                ? 'Track under moderation review'
                : 'Moderation decision finalized',
            message: artistMessage || defaultMsg,
          },
          { transaction },
        );
      }

      return {
        id: report.id,
        previousStatus,
        status: newStatus,
      };
    });
  }

  /**
   * Add an internal-only moderation note (never exposed to artists or reporters).
   */
  async addInternalNote(adminActor, reportId, note, ipAddress = null) {
    if (!isUuid(reportId)) throw new NotFoundException('Report not found');
    const cleanedNote = sanitizeText(note, { required: true, maxLength: MAX_NOTE_LENGTH });

    return withOrmTransaction(async (transaction) => {
      const report = await MusicReport.findByPk(reportId, { transaction });
      if (!report) throw new NotFoundException('Report not found');

      const action = await MusicReportAction.create(
        {
          report_id: report.id,
          admin_id: adminActor.userId,
          action_type: 'INTERNAL_NOTE',
          previous_status: report.status,
          new_status: report.status,
          internal_note: cleanedNote,
        },
        { transaction },
      );

      await AdminAuditLog.create(
        {
          actor_id: adminActor.userId,
          actor_role: adminActor.role || 'admin',
          action: 'MUSIC_REPORT_NOTE_ADDED',
          target_type: 'music_report',
          target_id: report.id,
          details_json: { trackId: report.track_id },
          ip_address: ipAddress,
        },
        { transaction },
      );

      return {
        id: action.id,
        reportId: report.id,
        internalNote: cleanedNote,
        createdAt: action.created_at,
      };
    });
  }

  /**
   * Execute a moderation action transactionally (DISABLE_TRACK, RESTORE_TRACK, REMOVE_TRACK,
   * REQUEST_INFO, DISMISS_DUPLICATE, RESOLVE, REJECT).
   * Preserves track metadata, analytics, and underlying media objects when disabling/removing.
   */
  async executeModerationAction(adminActor, reportId, payload = {}, ipAddress = null) {
    if (!isUuid(reportId)) throw new NotFoundException('Report not found');

    const actionType = String(payload.actionType || payload.action || '')
      .trim()
      .toUpperCase();
    const ALLOWED_ACTIONS = [
      'REQUEST_INFO',
      'DISABLE_TRACK',
      'RESTORE_TRACK',
      'REMOVE_TRACK',
      'DISMISS_DUPLICATE',
      'RESOLVE',
      'REJECT',
    ];
    if (!ALLOWED_ACTIONS.includes(actionType)) {
      throw new BadRequestException(
        `Invalid actionType. Allowed: ${ALLOWED_ACTIONS.join(', ')}`,
      );
    }

    const reason = sanitizeText(payload.reason || '', { maxLength: MAX_NOTE_LENGTH });
    const internalNote = sanitizeText(payload.internalNote || '', {
      maxLength: MAX_NOTE_LENGTH,
    });
    const artistMessage = sanitizeText(payload.artistMessage || '', {
      maxLength: MAX_NOTE_LENGTH,
    });

    return withOrmTransaction(async (transaction) => {
      const report = await MusicReport.findByPk(reportId, {
        include: [
          {
            model: Track,
            as: 'track',
            include: [{ model: Artist, as: 'artist', attributes: ['id', 'user_id', 'name'] }],
          },
        ],
        transaction,
      });
      if (!report || !report.track) {
        throw new NotFoundException('Report or associated track not found');
      }

      const previousStatus = report.status;
      let nextStatus = previousStatus;
      let trackStatus = report.track.status;
      let notifType = null;
      let notifTitle = '';
      let notifBody = '';
      const now = new Date();

      if (actionType === 'REQUEST_INFO') {
        nextStatus = 'UNDER_REVIEW';
        notifType = 'INFO_REQUESTED';
        notifTitle = 'Additional information requested';
        notifBody =
          artistMessage ||
          `Our moderation team needs additional information regarding your track "${report.track.title}".`;
      } else if (actionType === 'DISABLE_TRACK') {
        nextStatus = 'UNDER_REVIEW';
        trackStatus = 'hidden';
        await report.track.update({ status: 'hidden' }, { transaction });
        await this._upsertTrackModeration(
          report.track.id,
          {
            moderation_status: 'DISABLED',
            reason: reason || 'Temporarily disabled pending moderation review',
            disabled_at: now,
            disabled_by: adminActor.userId,
          },
          transaction,
        );
        notifType = 'TRACK_DISABLED';
        notifTitle = 'Track temporarily disabled';
        notifBody =
          artistMessage ||
          `Your track "${report.track.title}" has been temporarily disabled during moderation review. ${reason ? `Reason: ${reason}` : ''}`.trim();
      } else if (actionType === 'RESTORE_TRACK') {
        nextStatus = 'RESOLVED';
        trackStatus = 'published';
        await report.track.update({ status: 'published' }, { transaction });
        await this._upsertTrackModeration(
          report.track.id,
          {
            moderation_status: 'ACTIVE',
            reason: reason || 'Restored after moderation review',
            restored_at: now,
            restored_by: adminActor.userId,
          },
          transaction,
        );
        notifType = 'TRACK_RESTORED';
        notifTitle = 'Track restored';
        notifBody =
          artistMessage ||
          `Your track "${report.track.title}" has been restored and is available again.`;
      } else if (actionType === 'REMOVE_TRACK') {
        nextStatus = 'RESOLVED';
        trackStatus = 'removed';
        await report.track.update({ status: 'removed' }, { transaction });
        await this._upsertTrackModeration(
          report.track.id,
          {
            moderation_status: 'REMOVED',
            reason: reason || 'Removed following moderation review',
            disabled_at: now,
            disabled_by: adminActor.userId,
          },
          transaction,
        );
        notifType = 'DECISION_FINALIZED';
        notifTitle = 'Track removed after moderation review';
        notifBody =
          artistMessage ||
          `Your track "${report.track.title}" has been removed following moderation review. ${reason ? `Reason: ${reason}` : ''}`.trim();
      } else if (actionType === 'DISMISS_DUPLICATE') {
        nextStatus = 'DISMISSED';
      } else if (actionType === 'RESOLVE') {
        nextStatus = 'RESOLVED';
        notifType = 'DECISION_FINALIZED';
        notifTitle = 'Moderation review completed';
        notifBody =
          artistMessage ||
          `Moderation review for your track "${report.track.title}" has been resolved.`;
      } else if (actionType === 'REJECT') {
        nextStatus = 'REJECTED';
        notifType = 'DECISION_FINALIZED';
        notifTitle = 'Moderation report closed';
        notifBody =
          artistMessage ||
          `A moderation report regarding "${report.track.title}" was reviewed and closed with no action needed.`;
      }

      const isFinal = ['RESOLVED', 'REJECTED', 'DISMISSED'].includes(nextStatus);
      await report.update(
        {
          status: nextStatus,
          ...(reason ? { resolution_summary: reason } : {}),
          ...(isFinal ? { resolved_at: now, resolved_by: adminActor.userId } : {}),
        },
        { transaction },
      );

      await MusicReportAction.create(
        {
          report_id: report.id,
          admin_id: adminActor.userId,
          action_type: actionType,
          previous_status: previousStatus,
          new_status: nextStatus,
          internal_note: internalNote || reason || null,
          artist_message: notifBody || null,
        },
        { transaction },
      );

      await AdminAuditLog.create(
        {
          actor_id: adminActor.userId,
          actor_role: adminActor.role || 'admin',
          action: `MUSIC_MODERATION_${actionType}`,
          target_type: 'track',
          target_id: report.track.id,
          details_json: {
            reportId: report.id,
            previousStatus,
            newStatus: nextStatus,
            trackStatus,
            reason: reason || null,
          },
          ip_address: ipAddress,
        },
        { transaction },
      );

      if (notifType && report.track.artist) {
        await ArtistNotification.create(
          {
            artist_id: report.track.artist.id,
            user_id: report.track.artist.user_id || null,
            track_id: report.track.id,
            report_id: report.id,
            notification_type: notifType,
            title: notifTitle,
            message: notifBody,
          },
          { transaction },
        );
      }

      return {
        reportId: report.id,
        actionType,
        previousStatus,
        status: nextStatus,
        trackId: report.track.id,
        trackStatus,
      };
    });
  }

  async _upsertTrackModeration(trackId, fields, transaction) {
    const existing = await TrackModeration.findOne({
      where: { track_id: trackId },
      transaction,
    });
    if (existing) {
      await existing.update(fields, { transaction });
      return existing;
    }
    return TrackModeration.create({ track_id: trackId, ...fields }, { transaction });
  }

  /**
   * Artist-safe moderation reports & notifications for the authenticated artist's own tracks.
   * NEVER exposes reporter_id, reporter username/email, or internal admin notes.
   */
  async listArtistReports(userId) {
    const artist = await Artist.findOne({
      where: { user_id: userId },
      attributes: ['id', 'name'],
    });
    if (!artist) {
      return { reports: [], notifications: [], unreadNotificationCount: 0 };
    }

    const [tracks, notifications] = await Promise.all([
      Track.findAll({
        where: { artist_id: artist.id },
        attributes: ['id', 'title', 'cover_url', 'status', 'duration', 'artist_id'],
        include: [{ model: TrackModeration, as: 'moderation', required: false }],
      }),
      ArtistNotification.findAll({
        where: { artist_id: artist.id },
        include: [{ model: Track, as: 'track', attributes: ['id', 'title', 'status'] }],
        order: [['created_at', 'DESC']],
        limit: 50,
      }),
    ]);

    const trackIds = tracks.map((t) => t.id);
    const reports =
      trackIds.length > 0
        ? await MusicReport.findAll({
            where: { track_id: { [Op.in]: trackIds } },
            attributes: [
              'id',
              'track_id',
              'category',
              'status',
              'resolution_summary',
              'resolved_at',
              'created_at',
              'updated_at',
            ],
            order: [['created_at', 'DESC']],
          })
        : [];

    const trackById = new Map(tracks.map((t) => [t.id, t]));

    return {
      reports: reports.map((r) => {
        const plain = typeof r.get === 'function' ? r.get({ plain: true }) : r;
        const tr = trackById.get(plain.track_id);
        return {
          id: plain.id,
          trackId: plain.track_id,
          track: tr ? formatTrackSummary(tr) : null,
          category: plain.category,
          status: plain.status,
          resolutionSummary: plain.resolution_summary || null,
          resolvedAt: plain.resolved_at || null,
          createdAt: plain.created_at,
          updatedAt: plain.updated_at,
        };
      }),
      notifications: notifications.map((n) => {
        const plain = typeof n.get === 'function' ? n.get({ plain: true }) : n;
        return {
          id: plain.id,
          trackId: plain.track_id,
          trackTitle: plain.track?.title || null,
          reportId: plain.report_id,
          type: plain.notification_type,
          title: plain.title,
          message: plain.message,
          isRead: Boolean(plain.is_read),
          createdAt: plain.created_at,
        };
      }),
      unreadNotificationCount: notifications.filter((n) => !n.is_read).length,
    };
  }

  /**
   * Single artist-safe report view (verifies track ownership to prevent IDOR).
   * Strips reporter identity and internal admin notes.
   */
  async getArtistReportDetail(userId, reportId) {
    if (!isUuid(reportId)) {
      throw new NotFoundException('Report not found');
    }

    const artist = await Artist.findOne({
      where: { user_id: userId },
      attributes: ['id', 'name'],
    });
    if (!artist) {
      throw new ForbiddenException('Artist profile required');
    }

    const report = await MusicReport.findByPk(reportId, {
      attributes: [
        'id',
        'track_id',
        'category',
        'status',
        'resolution_summary',
        'resolved_at',
        'created_at',
        'updated_at',
      ],
      include: [
        {
          model: Track,
          as: 'track',
          attributes: ['id', 'title', 'cover_url', 'status', 'duration', 'artist_id'],
          include: [{ model: TrackModeration, as: 'moderation', required: false }],
        },
        {
          model: MusicReportAction,
          as: 'actions',
          attributes: ['id', 'action_type', 'new_status', 'artist_message', 'created_at'],
        },
      ],
    });

    if (!report || !report.track || report.track.artist_id !== artist.id) {
      throw new ForbiddenException('You do not have access to this moderation record');
    }

    const plain = typeof report.get === 'function' ? report.get({ plain: true }) : report;
    // Only include actions that have a message intended for the artist or public status change
    const artistUpdates = (plain.actions || [])
      .filter((a) => a.action_type !== 'INTERNAL_NOTE' && a.artist_message)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .map((a) => ({
        id: a.id,
        actionType: a.action_type,
        status: a.new_status,
        message: a.artist_message,
        createdAt: a.created_at,
      }));

    return {
      id: plain.id,
      trackId: plain.track_id,
      track: formatTrackSummary(plain.track),
      category: plain.category,
      status: plain.status,
      resolutionSummary: plain.resolution_summary || null,
      resolvedAt: plain.resolved_at || null,
      createdAt: plain.created_at,
      updates: artistUpdates,
    };
  }

  async markArtistNotificationRead(userId, notificationId) {
    if (!isUuid(notificationId)) {
      throw new NotFoundException('Notification not found');
    }
    const artist = await Artist.findOne({ where: { user_id: userId }, attributes: ['id'] });
    if (!artist) throw new ForbiddenException('Artist profile required');

    const notif = await ArtistNotification.findOne({
      where: { id: notificationId, artist_id: artist.id },
    });
    if (!notif) throw new NotFoundException('Notification not found');

    await notif.update({ is_read: true });
    return { id: notif.id, isRead: true };
  }
}
