import {
  Injectable,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Op, isUuid, withOrmTransaction } from '../database/orm';
import {
  User,
  Profile,
  Artist,
  ArtistApplication,
  Track,
  TrackModeration,
  Playlist,
  MusicReport,
  MusicReportAction,
  ArtistNotification,
  UserViolation,
  UserSession,
  AdminAuditLog,
} from '../database/models';
import { RbacService } from '../auth/rbac.service';
import { PERMISSIONS } from '../auth/permissions';

const VALID_PRIORITIES = new Set(['low', 'normal', 'high', 'urgent']);
const COPYRIGHT_CATEGORIES = ['COPYRIGHT_INFRINGEMENT', 'UNAUTHORIZED_UPLOAD'];

function toPlain(item) {
  return item && typeof item.get === 'function' ? item.get({ plain: true }) : item;
}

function sanitizeReason(raw, { required = false, maxLength = 1000 } = {}) {
  const cleaned = String(raw || '').replace(/\0/g, '').trim().slice(0, maxLength);
  if (required && cleaned.length < 3) {
    throw new BadRequestException('A clear moderation reason (at least 3 characters) is required');
  }
  return cleaned;
}

@Injectable()
export class ModerationService {
  constructor(rbacService) {
    this.rbacService = rbacService || new RbacService();
  }

  async _recordAudit(
    {
      actor,
      action,
      targetType,
      targetId = null,
      previousState = null,
      newState = null,
      reason = null,
      extra = {},
      ipAddress = null,
      requestId = null,
    },
    transaction = undefined,
  ) {
    return AdminAuditLog.create(
      {
        actor_id: isUuid(actor?.userId) ? actor.userId : null,
        actor_role: actor?.role || 'moderator',
        action,
        target_type: targetType,
        target_id: targetId ? String(targetId) : null,
        details_json: {
          ...(previousState !== null ? { previousState } : {}),
          ...(newState !== null ? { newState } : {}),
          ...(reason ? { reason } : {}),
          ...extra,
        },
        ip_address: ipAddress || null,
        request_id: requestId || null,
      },
      { transaction },
    );
  }

  // ---------------------------------------------------------------------------
  // 1. Moderator Overview Dashboard (Real Backend Data Only)
  // ---------------------------------------------------------------------------
  async getOverview(actor) {
    const [
      pendingReports,
      underReviewReports,
      assignedTasks,
      resolvedReports,
      pendingArtistApps,
      hiddenTracks,
      suspendedUsers,
      resolvedRows,
      recentActions,
    ] = await Promise.all([
      MusicReport.count({ where: { status: 'PENDING' } }),
      MusicReport.count({ where: { status: 'UNDER_REVIEW' } }),
      MusicReport.count({
        where: {
          assigned_moderator_id: actor.userId,
          status: { [Op.in]: ['PENDING', 'UNDER_REVIEW'] },
        },
      }),
      MusicReport.count({ where: { status: { [Op.in]: ['RESOLVED', 'DISMISSED', 'REJECTED'] } } }),
      ArtistApplication.count({ where: { status: 'pending' } }).catch(() => 0),
      Track.count({ where: { status: 'hidden' } }),
      User.count({ where: { is_suspended: true } }).catch(() => 0),
      MusicReport.findAll({
        where: {
          status: { [Op.in]: ['RESOLVED', 'DISMISSED', 'REJECTED'] },
          resolved_at: { [Op.ne]: null },
        },
        attributes: ['created_at', 'resolved_at'],
        limit: 500,
        order: [['resolved_at', 'DESC']],
      }),
      AdminAuditLog.findAll({
        where: { actor_id: actor.userId },
        order: [['created_at', 'DESC']],
        limit: 12,
      }),
    ]);

    let avgResolutionHours = null;
    if (resolvedRows.length > 0) {
      const totalMs = resolvedRows.reduce((sum, r) => {
        const diff = new Date(r.resolved_at).getTime() - new Date(r.created_at).getTime();
        return sum + Math.max(0, diff);
      }, 0);
      avgResolutionHours = Number((totalMs / resolvedRows.length / 3_600_000).toFixed(1));
    }

    return {
      kpis: {
        pending_reports: Number(pendingReports || 0),
        under_review_reports: Number(underReviewReports || 0),
        pending_track_reviews: Number(hiddenTracks || 0) + Number(pendingReports || 0),
        assigned_tasks: Number(assignedTasks || 0),
        resolved_reports: Number(resolvedReports || 0),
        pending_artist_applications: Number(pendingArtistApps || 0),
        suspended_accounts: Number(suspendedUsers || 0),
        avg_resolution_hours: avgResolutionHours,
      },
      recent_actions: recentActions.map(toPlain),
    };
  }

  // ---------------------------------------------------------------------------
  // 2. Reports Queue & Report Detail
  // ---------------------------------------------------------------------------
  async listReports(actor, query = {}) {
    const page = Math.max(parseInt(query.page, 10) || 1, 1);
    const pageSize = Math.min(Math.max(parseInt(query.pageSize, 10) || 20, 1), 100);
    const where = {};

    if (query.status && query.status !== 'all') {
      where.status = String(query.status).toUpperCase();
    }
    if (query.category && query.category !== 'all') {
      where.category = String(query.category).toUpperCase();
    }
    if (query.copyrightOnly === 'true' || query.copyrightOnly === true) {
      where.category = { [Op.in]: COPYRIGHT_CATEGORIES };
    }
    if (query.priority && VALID_PRIORITIES.has(String(query.priority).toLowerCase())) {
      where.priority = String(query.priority).toLowerCase();
    }
    if (query.assignedToMe === 'true' || query.assignedToMe === true) {
      where.assigned_moderator_id = actor.userId;
    }
    if (query.escalated === 'true' || query.escalated === true) {
      where.escalated_to_admin = true;
    }

    const search = String(query.search || '').trim().toLowerCase();

    const rows = await MusicReport.findAll({
      where,
      include: [
        {
          model: Track,
          as: 'track',
          required: false,
          attributes: ['id', 'title', 'cover_url', 'status', 'artist_id'],
          include: [{ model: Artist, as: 'artist', attributes: ['id', 'name'] }],
        },
        { model: User, as: 'reporter', attributes: ['id', 'username'] },
        { model: User, as: 'assignedModerator', attributes: ['id', 'username'] },
      ],
      order: [['created_at', 'DESC']],
    });

    let mapped = rows.map((m) => {
      const r = toPlain(m);
      return {
        id: r.id,
        track_id: r.track_id,
        track_title: r.track?.title || 'Deleted Track',
        track_cover_url: r.track?.cover_url || null,
        track_status: r.track?.status || 'unknown',
        artist_name: r.track?.artist?.name || 'Unknown Artist',
        reporter_username: r.reporter?.username || 'Anonymous',
        category: r.category,
        description: r.description,
        priority: r.priority || 'normal',
        status: r.status,
        escalated_to_admin: Boolean(r.escalated_to_admin),
        assigned_moderator_id: r.assigned_moderator_id || null,
        assigned_moderator_username: r.assignedModerator?.username || null,
        created_at: r.created_at,
        resolved_at: r.resolved_at,
      };
    });

    if (search) {
      mapped = mapped.filter(
        (item) =>
          item.track_title.toLowerCase().includes(search) ||
          item.artist_name.toLowerCase().includes(search) ||
          item.category.toLowerCase().includes(search) ||
          (item.description || '').toLowerCase().includes(search),
      );
    }

    const total = mapped.length;
    const items = mapped.slice((page - 1) * pageSize, page * pageSize);
    return { items, total, page, pageSize };
  }

  async getReportDetail(reportId) {
    if (!isUuid(reportId)) throw new NotFoundException('Report not found');

    const reportModel = await MusicReport.findByPk(reportId, {
      include: [
        {
          model: Track,
          as: 'track',
          include: [
            { model: Artist, as: 'artist', attributes: ['id', 'name', 'avatar_url', 'is_verified'] },
            { model: TrackModeration, as: 'moderation', required: false },
          ],
        },
        { model: User, as: 'reporter', attributes: ['id', 'username'] },
        { model: User, as: 'assignedModerator', attributes: ['id', 'username'] },
        {
          model: MusicReportAction,
          as: 'actions',
          include: [{ model: User, as: 'admin', attributes: ['id', 'username', 'role'] }],
        },
      ],
    });
    if (!reportModel) throw new NotFoundException('Report not found');
    const report = toPlain(reportModel);

    const relatedReports = await MusicReport.findAll({
      where: { track_id: report.track_id, id: { [Op.ne]: report.id } },
      attributes: ['id', 'category', 'status', 'priority', 'created_at'],
      order: [['created_at', 'DESC']],
      limit: 10,
    });

    const actions = (report.actions || []).sort(
      (a, b) => new Date(b.created_at) - new Date(a.created_at),
    );

    return {
      id: report.id,
      category: report.category,
      description: report.description,
      rights_claim_info: report.rights_claim_info || {},
      status: report.status,
      priority: report.priority || 'normal',
      escalated_to_admin: Boolean(report.escalated_to_admin),
      escalated_at: report.escalated_at || null,
      escalation_reason: report.escalation_reason || null,
      resolution_summary: report.resolution_summary || null,
      assigned_moderator: report.assignedModerator || null,
      reporter: report.reporter ? { id: report.reporter.id, username: report.reporter.username } : null,
      track: report.track
        ? {
            id: report.track.id,
            title: report.track.title,
            audio_url: report.track.audio_url,
            cover_url: report.track.cover_url,
            duration: report.track.duration,
            genre: report.track.genre,
            status: report.track.status,
            artist: report.track.artist || null,
            moderation: report.track.moderation || null,
          }
        : null,
      related_reports: relatedReports.map(toPlain),
      internal_notes: actions
        .filter((a) => a.internal_note)
        .map((a) => ({
          id: a.id,
          note: a.internal_note,
          actor: a.admin?.username || 'Moderator',
          created_at: a.created_at,
        })),
      history: actions.map((a) => ({
        id: a.id,
        action_type: a.action_type,
        previous_status: a.previous_status,
        new_status: a.new_status,
        internal_note: a.internal_note,
        actor: a.admin?.username || 'Moderator',
        actor_role: a.admin?.role || 'moderator',
        created_at: a.created_at,
      })),
      created_at: report.created_at,
      resolved_at: report.resolved_at,
    };
  }

  async assignReportToSelf(actor, reportId, reqMeta = {}) {
    if (!isUuid(reportId)) throw new NotFoundException('Report not found');

    return withOrmTransaction(async (transaction) => {
      const report = await MusicReport.findByPk(reportId, {
        lock: transaction.LOCK.UPDATE,
        transaction,
      });
      if (!report) throw new NotFoundException('Report not found');

      const prevState = {
        status: report.status,
        assigned_moderator_id: report.assigned_moderator_id,
      };
      const nextStatus = report.status === 'PENDING' ? 'UNDER_REVIEW' : report.status;

      await report.update(
        {
          assigned_moderator_id: actor.userId, // Strictly derived from authenticated session
          status: nextStatus,
          updated_at: new Date(),
        },
        { transaction },
      );

      await MusicReportAction.create(
        {
          report_id: report.id,
          admin_id: actor.userId,
          action_type: 'ASSIGNED_SELF',
          previous_status: prevState.status,
          new_status: nextStatus,
          internal_note: 'Assigned report to self for review',
        },
        { transaction },
      );

      await this._recordAudit(
        {
          actor,
          action: 'MOD_REPORT_ASSIGNED',
          targetType: 'music_report',
          targetId: report.id,
          previousState: prevState,
          newState: { status: nextStatus, assigned_moderator_id: actor.userId },
          ...reqMeta,
        },
        transaction,
      );

      return { id: report.id, status: nextStatus, assigned_moderator_id: actor.userId };
    });
  }

  async updateReportStatus(actor, reportId, { status, reason = '', resolutionSummary = '' } = {}, reqMeta = {}) {
    if (!isUuid(reportId)) throw new NotFoundException('Report not found');
    const nextStatus = String(status || '').trim().toUpperCase();
    if (!['UNDER_REVIEW', 'RESOLVED', 'DISMISSED', 'REJECTED'].includes(nextStatus)) {
      throw new BadRequestException('Invalid report status');
    }

    const cleanReason = sanitizeReason(reason || resolutionSummary, {
      required: ['RESOLVED', 'DISMISSED', 'REJECTED'].includes(nextStatus),
    });

    return withOrmTransaction(async (transaction) => {
      const report = await MusicReport.findByPk(reportId, {
        lock: transaction.LOCK.UPDATE,
        transaction,
      });
      if (!report) throw new NotFoundException('Report not found');

      const prevStatus = report.status;
      const now = new Date();
      const isFinal = ['RESOLVED', 'DISMISSED', 'REJECTED'].includes(nextStatus);

      await report.update(
        {
          status: nextStatus,
          resolution_summary: isFinal ? cleanReason : report.resolution_summary,
          resolved_at: isFinal ? now : report.resolved_at,
          resolved_by: isFinal ? actor.userId : report.resolved_by,
          assigned_moderator_id: report.assigned_moderator_id || actor.userId,
          updated_at: now,
        },
        { transaction },
      );

      await MusicReportAction.create(
        {
          report_id: report.id,
          admin_id: actor.userId,
          action_type: `STATUS_${nextStatus}`,
          previous_status: prevStatus,
          new_status: nextStatus,
          internal_note: cleanReason || null,
        },
        { transaction },
      );

      await this._recordAudit(
        {
          actor,
          action: `MOD_REPORT_${nextStatus}`,
          targetType: 'music_report',
          targetId: report.id,
          previousState: { status: prevStatus },
          newState: { status: nextStatus },
          reason: cleanReason,
          ...reqMeta,
        },
        transaction,
      );

      return { id: report.id, previous_status: prevStatus, status: nextStatus };
    });
  }

  async addReportNote(actor, reportId, note, reqMeta = {}) {
    if (!isUuid(reportId)) throw new NotFoundException('Report not found');
    const cleaned = sanitizeReason(note, { required: true, maxLength: 2000 });

    return withOrmTransaction(async (transaction) => {
      const report = await MusicReport.findByPk(reportId, { transaction });
      if (!report) throw new NotFoundException('Report not found');

      const action = await MusicReportAction.create(
        {
          report_id: report.id,
          admin_id: actor.userId,
          action_type: 'INTERNAL_NOTE',
          previous_status: report.status,
          new_status: report.status,
          internal_note: cleaned,
        },
        { transaction },
      );

      await this._recordAudit(
        {
          actor,
          action: 'MOD_REPORT_NOTE_ADDED',
          targetType: 'music_report',
          targetId: report.id,
          reason: cleaned,
          ...reqMeta,
        },
        transaction,
      );

      return { id: action.id, report_id: report.id, note: cleaned, created_at: action.created_at };
    });
  }

  async escalateReport(actor, reportId, reason, reqMeta = {}) {
    if (!isUuid(reportId)) throw new NotFoundException('Report not found');
    const cleanReason = sanitizeReason(reason, { required: true });

    return withOrmTransaction(async (transaction) => {
      const report = await MusicReport.findByPk(reportId, {
        lock: transaction.LOCK.UPDATE,
        transaction,
      });
      if (!report) throw new NotFoundException('Report not found');

      const now = new Date();
      await report.update(
        {
          escalated_to_admin: true,
          escalated_at: now,
          escalation_reason: cleanReason,
          priority: 'urgent',
          status: report.status === 'PENDING' ? 'UNDER_REVIEW' : report.status,
          updated_at: now,
        },
        { transaction },
      );

      await MusicReportAction.create(
        {
          report_id: report.id,
          admin_id: actor.userId,
          action_type: 'ESCALATED_TO_ADMIN',
          previous_status: report.status,
          new_status: report.status,
          internal_note: cleanReason,
        },
        { transaction },
      );

      await this._recordAudit(
        {
          actor,
          action: 'MOD_REPORT_ESCALATED',
          targetType: 'music_report',
          targetId: report.id,
          previousState: { escalated_to_admin: false },
          newState: { escalated_to_admin: true, priority: 'urgent' },
          reason: cleanReason,
          ...reqMeta,
        },
        transaction,
      );

      return { id: report.id, escalated_to_admin: true, priority: 'urgent' };
    });
  }

  // ---------------------------------------------------------------------------
  // 3. Music / Track Review Moderation (NEVER Permanently Deletes Tracks)
  // ---------------------------------------------------------------------------
  async listTracks(query = {}) {
    const page = Math.max(parseInt(query.page, 10) || 1, 1);
    const pageSize = Math.min(Math.max(parseInt(query.pageSize, 10) || 20, 1), 100);
    const where = {};

    if (query.status && ['published', 'hidden', 'removed'].includes(query.status)) {
      where.status = query.status;
    }
    if (query.search && String(query.search).trim()) {
      where.title = { [Op.iLike]: `%${String(query.search).trim()}%` };
    }

    const { count, rows } = await Track.findAndCountAll({
      where,
      include: [
        { model: Artist, as: 'artist', attributes: ['id', 'name'] },
        { model: TrackModeration, as: 'moderation', required: false },
      ],
      order: [['created_at', 'DESC']],
      limit: pageSize,
      offset: (page - 1) * pageSize,
    });

    const trackIds = rows.map((r) => r.id);
    const openReports = trackIds.length
      ? await MusicReport.findAll({
          where: {
            track_id: { [Op.in]: trackIds },
            status: { [Op.in]: ['PENDING', 'UNDER_REVIEW'] },
          },
          attributes: ['track_id'],
        })
      : [];

    const reportCountMap = new Map();
    for (const rep of openReports) {
      reportCountMap.set(rep.track_id, (reportCountMap.get(rep.track_id) || 0) + 1);
    }

    return {
      items: rows.map((m) => {
        const t = toPlain(m);
        return {
          id: t.id,
          title: t.title,
          cover_url: t.cover_url,
          audio_url: t.audio_url,
          genre: t.genre || null,
          duration: Number(t.duration || 0),
          status: t.status || 'published',
          artist_id: t.artist_id,
          artist_name: t.artist?.name || 'Unknown Artist',
          moderation_status: t.moderation?.moderation_status || 'ACTIVE',
          moderation_reason: t.moderation?.reason || null,
          open_reports_count: reportCountMap.get(t.id) || 0,
          created_at: t.created_at,
        };
      }),
      total: Number(count || 0),
      page,
      pageSize,
    };
  }

  async getTrackReviewDetail(trackId) {
    if (!isUuid(trackId)) throw new NotFoundException('Track not found');
    const trackModel = await Track.findByPk(trackId, {
      include: [
        { model: Artist, as: 'artist', attributes: ['id', 'name', 'avatar_url', 'genre', 'is_verified'] },
        { model: TrackModeration, as: 'moderation', required: false },
      ],
    });
    if (!trackModel) throw new NotFoundException('Track not found');
    const track = toPlain(trackModel);

    const [reports, auditLogs] = await Promise.all([
      MusicReport.findAll({
        where: { track_id: trackId },
        attributes: ['id', 'category', 'description', 'status', 'priority', 'created_at'],
        order: [['created_at', 'DESC']],
        limit: 20,
      }),
      AdminAuditLog.findAll({
        where: { target_type: 'track', target_id: trackId },
        include: [{ model: User, as: 'actor', attributes: ['username', 'role'] }],
        order: [['created_at', 'DESC']],
        limit: 20,
      }),
    ]);

    return {
      track: {
        id: track.id,
        title: track.title,
        genre: track.genre || null,
        audio_url: track.audio_url,
        cover_url: track.cover_url,
        duration: Number(track.duration || 0),
        status: track.status || 'published',
        is_premium_only: Boolean(track.is_premium_only),
        created_at: track.created_at,
        artist: track.artist || null,
        moderation: track.moderation || null,
      },
      related_reports: reports.map(toPlain),
      moderation_history: auditLogs.map((l) => {
        const p = toPlain(l);
        return {
          id: p.id,
          action: p.action,
          actor_username: p.actor?.username || 'System',
          actor_role: p.actor_role,
          details: p.details_json || {},
          created_at: p.created_at,
        };
      }),
    };
  }

  async reviewTrack(actor, trackId, { action, reason = '' } = {}, reqMeta = {}) {
    if (!isUuid(trackId)) throw new NotFoundException('Track not found');
    const act = String(action || '').trim().toLowerCase();
    const REQUIRED_PERM_MAP = {
      approve: PERMISSIONS.TRACKS_APPROVE,
      reject: PERMISSIONS.TRACKS_REJECT,
      request_changes: PERMISSIONS.TRACKS_REQUEST_CHANGES,
      disable: PERMISSIONS.TRACKS_DISABLE,
      restore: PERMISSIONS.TRACKS_RESTORE,
      escalate: PERMISSIONS.REPORTS_ESCALATE,
    };
    const neededPerm = REQUIRED_PERM_MAP[act];
    if (!neededPerm) {
      throw new BadRequestException(
        'action must be one of: approve, reject, request_changes, disable, restore, escalate',
      );
    }

    if (actor.role !== 'admin' && !(actor.permissions || []).includes(neededPerm)) {
      throw new ForbiddenException(`Missing permission: ${neededPerm}`);
    }

    const needsReason = ['reject', 'request_changes', 'disable', 'escalate'].includes(act);
    const cleanReason = sanitizeReason(reason, { required: needsReason });

    return withOrmTransaction(async (transaction) => {
      const track = await Track.findByPk(trackId, {
        include: [{ model: Artist, as: 'artist', attributes: ['id', 'user_id', 'name'] }],
        lock: transaction.LOCK.UPDATE,
        transaction,
      });
      if (!track) throw new NotFoundException('Track not found');

      const previousStatus = track.status;
      let nextStatus = previousStatus;
      let modStatus = 'ACTIVE';
      const now = new Date();

      if (act === 'approve' || act === 'restore') {
        nextStatus = 'published';
        modStatus = 'ACTIVE';
      } else if (act === 'reject' || act === 'disable') {
        nextStatus = 'hidden';
        modStatus = 'DISABLED';
      } else if (act === 'request_changes') {
        modStatus = 'UNDER_REVIEW';
      } else if (act === 'escalate') {
        modStatus = 'UNDER_REVIEW';
      }

      if (nextStatus !== previousStatus) {
        await track.update({ status: nextStatus, updated_at: now }, { transaction });
      }

      const [modRecord, created] = await TrackModeration.findOrCreate({
        where: { track_id: track.id },
        defaults: {
          track_id: track.id,
          moderation_status: modStatus,
          reason: cleanReason || `Track ${act}`,
          disabled_at: modStatus === 'DISABLED' ? now : null,
          disabled_by: modStatus === 'DISABLED' ? actor.userId : null,
          restored_at: modStatus === 'ACTIVE' ? now : null,
          restored_by: modStatus === 'ACTIVE' ? actor.userId : null,
        },
        transaction,
      });
      if (!created) {
        await modRecord.update(
          {
            moderation_status: modStatus,
            reason: cleanReason || modRecord.reason,
            ...(modStatus === 'DISABLED' ? { disabled_at: now, disabled_by: actor.userId } : {}),
            ...(modStatus === 'ACTIVE' ? { restored_at: now, restored_by: actor.userId } : {}),
            updated_at: now,
          },
          { transaction },
        );
      }

      if (track.artist_id && ['reject', 'request_changes', 'disable', 'restore'].includes(act)) {
        await ArtistNotification.create(
          {
            artist_id: track.artist_id,
            track_id: track.id,
            type: act === 'restore' ? 'TRACK_RESTORED' : act === 'request_changes' ? 'INFO_REQUESTED' : 'TRACK_DISABLED',
            title: `Track review update: ${act.replace('_', ' ')}`,
            message:
              cleanReason ||
              `Moderation status for "${track.title}" has been updated (${act.replace('_', ' ')}).`,
          },
          { transaction },
        ).catch(() => {});
      }

      await this._recordAudit(
        {
          actor,
          action: `MOD_TRACK_${act.toUpperCase()}`,
          targetType: 'track',
          targetId: track.id,
          previousState: { status: previousStatus },
          newState: { status: nextStatus, moderation_status: modStatus },
          reason: cleanReason,
          ...reqMeta,
        },
        transaction,
      );

      return {
        id: track.id,
        action: act,
        previous_status: previousStatus,
        status: nextStatus,
        moderation_status: modStatus,
      };
    });
  }

  // ---------------------------------------------------------------------------
  // 4. Playlist Moderation (Public Playlists ONLY — Never Private, Never Delete)
  // ---------------------------------------------------------------------------
  async listPublicPlaylists(query = {}) {
    const page = Math.max(parseInt(query.page, 10) || 1, 1);
    const pageSize = Math.min(Math.max(parseInt(query.pageSize, 10) || 20, 1), 100);
    const where = { is_public: true };

    if (query.status && ['active', 'reported', 'hidden'].includes(query.status)) {
      where.status = query.status;
    }
    if (query.search && String(query.search).trim()) {
      where.name = { [Op.iLike]: `%${String(query.search).trim()}%` };
    }

    const { count, rows } = await Playlist.findAndCountAll({
      where,
      include: [{ model: User, as: 'owner', attributes: ['id', 'username'] }],
      order: [['updated_at', 'DESC']],
      limit: pageSize,
      offset: (page - 1) * pageSize,
    });

    return {
      items: rows.map((m) => {
        const p = toPlain(m);
        return {
          id: p.id,
          name: p.name,
          is_public: Boolean(p.is_public),
          status: p.status || 'active',
          owner_username: p.owner?.username || 'Unknown',
          created_at: p.created_at,
          updated_at: p.updated_at,
        };
      }),
      total: Number(count || 0),
      page,
      pageSize,
    };
  }

  async moderatePlaylist(actor, playlistId, { action, reason = '' } = {}, reqMeta = {}) {
    if (!isUuid(playlistId)) throw new NotFoundException('Playlist not found');
    const act = String(action || '').trim().toLowerCase();
    if (!['hide', 'restore'].includes(act)) {
      throw new BadRequestException('action must be "hide" or "restore"');
    }

    const neededPerm = act === 'hide' ? PERMISSIONS.PLAYLISTS_HIDE : PERMISSIONS.PLAYLISTS_RESTORE;
    if (actor.role !== 'admin' && !(actor.permissions || []).includes(neededPerm)) {
      throw new ForbiddenException(`Missing permission: ${neededPerm}`);
    }

    const cleanReason = sanitizeReason(reason, { required: act === 'hide' });

    return withOrmTransaction(async (transaction) => {
      const playlist = await Playlist.findByPk(playlistId, {
        lock: transaction.LOCK.UPDATE,
        transaction,
      });
      if (!playlist) throw new NotFoundException('Playlist not found');
      if (!playlist.is_public) {
        throw new ForbiddenException(
          'Moderators cannot access or modify private user playlists',
        );
      }

      const prevStatus = playlist.status;
      const nextStatus = act === 'hide' ? 'hidden' : 'active';
      await playlist.update({ status: nextStatus, updated_at: new Date() }, { transaction });

      await this._recordAudit(
        {
          actor,
          action: act === 'hide' ? 'MOD_PLAYLIST_HIDDEN' : 'MOD_PLAYLIST_RESTORED',
          targetType: 'playlist',
          targetId: playlist.id,
          previousState: { status: prevStatus },
          newState: { status: nextStatus },
          reason: cleanReason,
          ...reqMeta,
        },
        transaction,
      );

      return { id: playlist.id, previous_status: prevStatus, status: nextStatus };
    });
  }

  // ---------------------------------------------------------------------------
  // 5. User Safety & Violations (NEVER targets Admin/Moderator, NEVER deletes)
  // ---------------------------------------------------------------------------
  async listUsers(query = {}) {
    const page = Math.max(parseInt(query.page, 10) || 1, 1);
    const pageSize = Math.min(Math.max(parseInt(query.pageSize, 10) || 20, 1), 100);
    const where = {};

    if (query.suspendedOnly === 'true' || query.suspendedOnly === true) {
      where.is_suspended = true;
    }
    if (query.search && String(query.search).trim()) {
      where.username = { [Op.iLike]: `%${String(query.search).trim()}%` };
    }

    // Strictly expose safe public account attributes only (no password, no 2FA secrets, no email)
    const { count, rows } = await User.findAndCountAll({
      where,
      attributes: [
        'id',
        'username',
        'role',
        'is_verified',
        'is_suspended',
        'suspended_at',
        'suspension_reason',
        'created_at',
      ],
      include: [{ model: Profile, as: 'profile', attributes: ['name', 'avatar_url'] }],
      order: [['created_at', 'DESC']],
      limit: pageSize,
      offset: (page - 1) * pageSize,
    });

    const userIds = rows.map((u) => u.id);
    const violations = userIds.length
      ? await UserViolation.findAll({
          where: { user_id: { [Op.in]: userIds } },
          attributes: ['user_id', 'action_type'],
        }).catch(() => [])
      : [];

    const violationCounts = new Map();
    for (const v of violations) {
      violationCounts.set(v.user_id, (violationCounts.get(v.user_id) || 0) + 1);
    }

    return {
      items: rows.map((m) => {
        const u = toPlain(m);
        return {
          id: u.id,
          username: u.username,
          display_name: u.profile?.name || u.username,
          avatar_url: u.profile?.avatar_url || null,
          role: u.role,
          is_verified: Boolean(u.is_verified),
          is_suspended: Boolean(u.is_suspended),
          suspended_at: u.suspended_at || null,
          suspension_reason: u.suspension_reason || null,
          violations_count: violationCounts.get(u.id) || 0,
          created_at: u.created_at,
        };
      }),
      total: Number(count || 0),
      page,
      pageSize,
    };
  }

  async getUserViolations(userId) {
    if (!isUuid(userId)) throw new NotFoundException('User not found');
    const user = await User.findByPk(userId, {
      attributes: ['id', 'username', 'role', 'is_verified', 'is_suspended', 'suspension_reason'],
    });
    if (!user) throw new NotFoundException('User not found');

    const rows = await UserViolation.findAll({
      where: { user_id: userId },
      include: [{ model: User, as: 'actor', attributes: ['username', 'role'] }],
      order: [['created_at', 'DESC']],
    });

    return {
      user: toPlain(user),
      violations: rows.map((m) => {
        const v = toPlain(m);
        return {
          id: v.id,
          action_type: v.action_type,
          reason: v.reason,
          actor_username: v.actor?.username || 'Moderator',
          actor_role: v.actor_role,
          created_at: v.created_at,
        };
      }),
    };
  }

  async _assertModerableTargetUser(actor, targetUserId, transaction) {
    if (!isUuid(targetUserId)) throw new NotFoundException('User not found');
    if (targetUserId === actor.userId) {
      throw new ForbiddenException('You cannot perform moderation actions on your own account');
    }
    const target = await User.findByPk(targetUserId, {
      attributes: ['id', 'username', 'role', 'is_suspended'],
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!target) throw new NotFoundException('User not found');

    // Moderators can NEVER moderate Admin or fellow Moderator accounts
    if (actor.role !== 'admin' && ['admin', 'moderator'].includes(target.role)) {
      throw new ForbiddenException(
        'Moderators cannot warn, suspend, or modify administrator or moderator accounts',
      );
    }
    if (target.role === 'admin') {
      throw new ForbiddenException('Administrator accounts cannot be moderated via this endpoint');
    }
    return target;
  }

  async warnUser(actor, targetUserId, reason, reqMeta = {}) {
    const cleanReason = sanitizeReason(reason, { required: true });
    return withOrmTransaction(async (transaction) => {
      const target = await this._assertModerableTargetUser(actor, targetUserId, transaction);
      const violation = await UserViolation.create(
        {
          user_id: target.id,
          actor_id: actor.userId,
          actor_role: actor.role,
          action_type: 'warning',
          reason: cleanReason,
        },
        { transaction },
      );

      await this._recordAudit(
        {
          actor,
          action: 'MOD_USER_WARNED',
          targetType: 'user',
          targetId: target.id,
          reason: cleanReason,
          ...reqMeta,
        },
        transaction,
      );

      return { id: violation.id, user_id: target.id, action_type: 'warning', reason: cleanReason };
    });
  }

  async suspendUser(actor, targetUserId, reason, reqMeta = {}) {
    const cleanReason = sanitizeReason(reason, { required: true });
    const result = await withOrmTransaction(async (transaction) => {
      const target = await this._assertModerableTargetUser(actor, targetUserId, transaction);
      const now = new Date();
      const prevSuspended = Boolean(target.is_suspended);

      await target.update(
        {
          is_suspended: true,
          suspended_at: now,
          suspension_reason: cleanReason,
          suspended_by: actor.userId,
          updated_at: now,
        },
        { transaction },
      );

      await UserSession.update(
        { revoked_at: now },
        { where: { user_id: target.id, revoked_at: null }, transaction },
      ).catch(() => {});

      await UserViolation.create(
        {
          user_id: target.id,
          actor_id: actor.userId,
          actor_role: actor.role,
          action_type: 'suspend',
          reason: cleanReason,
        },
        { transaction },
      );

      await this._recordAudit(
        {
          actor,
          action: 'MOD_USER_SUSPENDED',
          targetType: 'user',
          targetId: target.id,
          previousState: { is_suspended: prevSuspended },
          newState: { is_suspended: true },
          reason: cleanReason,
          ...reqMeta,
        },
        transaction,
      );

      return { user_id: target.id, is_suspended: true, reason: cleanReason };
    });

    await this.rbacService.invalidateUserPermissions(targetUserId);
    return result;
  }

  async restoreUser(actor, targetUserId, reason = '', reqMeta = {}) {
    const cleanReason = sanitizeReason(reason, { required: false }) || 'Suspension lifted';
    const result = await withOrmTransaction(async (transaction) => {
      const target = await this._assertModerableTargetUser(actor, targetUserId, transaction);
      const now = new Date();
      const prevSuspended = Boolean(target.is_suspended);

      await target.update(
        {
          is_suspended: false,
          suspended_at: null,
          suspension_reason: null,
          suspended_by: null,
          updated_at: now,
        },
        { transaction },
      );

      await UserViolation.create(
        {
          user_id: target.id,
          actor_id: actor.userId,
          actor_role: actor.role,
          action_type: 'restore',
          reason: cleanReason,
        },
        { transaction },
      );

      await this._recordAudit(
        {
          actor,
          action: 'MOD_USER_RESTORED',
          targetType: 'user',
          targetId: target.id,
          previousState: { is_suspended: prevSuspended },
          newState: { is_suspended: false },
          reason: cleanReason,
          ...reqMeta,
        },
        transaction,
      );

      return { user_id: target.id, is_suspended: false };
    });

    await this.rbacService.invalidateUserPermissions(targetUserId);
    return result;
  }

  // ---------------------------------------------------------------------------
  // 6. Personal Moderation History & Moderation Analytics
  // ---------------------------------------------------------------------------
  async getPersonalHistory(actor, query = {}) {
    const page = Math.max(parseInt(query.page, 10) || 1, 1);
    const pageSize = Math.min(Math.max(parseInt(query.pageSize, 10) || 20, 1), 100);

    // Strictly scoped to the authenticated actor's own actions
    const { count, rows } = await AdminAuditLog.findAndCountAll({
      where: { actor_id: actor.userId },
      order: [['created_at', 'DESC']],
      limit: pageSize,
      offset: (page - 1) * pageSize,
    });

    return {
      items: rows.map(toPlain),
      total: Number(count || 0),
      page,
      pageSize,
    };
  }

  async getModerationAnalytics() {
    const [allReports, recentViolations] = await Promise.all([
      MusicReport.findAll({
        attributes: ['status', 'category', 'priority', 'escalated_to_admin', 'created_at', 'resolved_at'],
      }),
      UserViolation.findAll({
        attributes: ['action_type', 'created_at'],
      }).catch(() => []),
    ]);

    const byStatus = {};
    const byCategory = {};
    let escalatedCount = 0;
    let resolvedCount = 0;
    let totalResolutionMs = 0;

    for (const r of allReports) {
      byStatus[r.status] = (byStatus[r.status] || 0) + 1;
      byCategory[r.category] = (byCategory[r.category] || 0) + 1;
      if (r.escalated_to_admin) escalatedCount += 1;
      if (r.resolved_at) {
        resolvedCount += 1;
        totalResolutionMs += Math.max(
          0,
          new Date(r.resolved_at).getTime() - new Date(r.created_at).getTime(),
        );
      }
    }

    const violationsByType = {};
    for (const v of recentViolations) {
      violationsByType[v.action_type] = (violationsByType[v.action_type] || 0) + 1;
    }

    return {
      total_reports: allReports.length,
      escalated_reports: escalatedCount,
      avg_resolution_hours:
        resolvedCount > 0
          ? Number((totalResolutionMs / resolvedCount / 3_600_000).toFixed(1))
          : null,
      by_status: Object.entries(byStatus).map(([status, count]) => ({ status, count })),
      by_category: Object.entries(byCategory)
        .map(([category, count]) => ({ category, count }))
        .sort((a, b) => b.count - a.count),
      violations_by_type: violationsByType,
    };
  }
}
