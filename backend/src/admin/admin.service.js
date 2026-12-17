import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import crypto from 'crypto';
import { Op, isUuid, withOrmTransaction } from '../database/orm';
import {
  User,
  Profile,
  Artist,
  ArtistApplication,
  Track,
  Payment,
  SubscriptionPlan,
  UserSubscription,
  SubscriptionHistory,
  UserFollowArtist,
  UserPermission,
} from '../database/models';
import { RbacService } from '../auth/rbac.service';
import { computeDelta } from './admin-analytics.service';
import {
  resolveArtistAvatar,
  resolveStoredAvatar,
  uploadArtistAvatar,
} from '../artist/artist-image';

const VALID_ROLES = ['listener', 'artist', 'admin', 'moderator'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const SAFE_USER_ATTRIBUTES = [
  'id',
  'username',
  'email',
  'role',
  'provider',
  'token',
  'is_verified',
  'is_premium',
  'created_at',
  'updated_at',
];

function toPlain(item) {
  return item && typeof item.get === 'function' ? item.get({ plain: true }) : item;
}

function toUsername(name) {
  return (name || 'artist').toLowerCase().replace(/[^a-z0-9]/g, '') || 'artist';
}

@Injectable()
export class AdminService {
  constructor(rbacService) {
    this.rbacService = rbacService || new RbacService();
  }

  async getStats() {
    const [totalUsers, totalArtists, totalTracks] = await Promise.all([
      User.count(),
      Artist.count(),
      Track.count(),
    ]);

    let totalRevenue = 0;
    let revenueGrowth = 0;
    let userGrowth = 0;
    let monthlyRevenue = [];

    try {
      const now = Date.now();
      const d30 = new Date(now - 30 * 24 * 60 * 60 * 1000);
      const d60 = new Date(now - 60 * 24 * 60 * 60 * 1000);
      const sixMonthsStart = new Date();
      sixMonthsStart.setUTCDate(1);
      sixMonthsStart.setUTCHours(0, 0, 0, 0);
      sixMonthsStart.setUTCMonth(sixMonthsStart.getUTCMonth() - 5);

      const [paidRows, curUsers, prevUsers] = await Promise.all([
        Payment.findAll({
          where: { status: { [Op.in]: ['Succeeded', 'PartiallyRefunded'] } },
          attributes: ['amount', 'refunded_amount', 'paid_at'],
        }),
        User.count({ where: { created_at: { [Op.gte]: d30 } } }),
        User.count({ where: { created_at: { [Op.gte]: d60, [Op.lt]: d30 } } }),
      ]);

      let curRev = 0;
      let prevRev = 0;
      const monthlyMap = new Map();

      for (const p of paidRows) {
        const net = Number(p.amount || 0) - Number(p.refunded_amount || 0);
        totalRevenue += net;
        if (p.paid_at) {
          const paidDate = new Date(p.paid_at);
          if (paidDate >= d30) curRev += net;
          else if (paidDate >= d60 && paidDate < d30) prevRev += net;

          if (paidDate >= sixMonthsStart) {
            const key = `${paidDate.getUTCFullYear()}-${String(paidDate.getUTCMonth() + 1).padStart(2, '0')}`;
            if (!monthlyMap.has(key)) {
              monthlyMap.set(key, {
                key,
                month: `${MONTH_NAMES[paidDate.getUTCMonth()]} ${paidDate.getUTCFullYear()}`,
                amount: 0,
              });
            }
            monthlyMap.get(key).amount += net;
          }
        }
      }

      revenueGrowth = computeDelta(curRev, prevRev).change_percent;
      userGrowth = computeDelta(curUsers, prevUsers).change_percent;
      monthlyRevenue = Array.from(monthlyMap.values())
        .sort((a, b) => a.key.localeCompare(b.key))
        .map(({ month, amount }) => ({ month, amount }));
    } catch {
      // If payments table is absent in minimal test schemas, return zeroes instead of fake data
    }

    return {
      total_users: Number(totalUsers || 0),
      total_artists: Number(totalArtists || 0),
      total_tracks: Number(totalTracks || 0),
      total_revenue: totalRevenue,
      revenue_growth: revenueGrowth,
      user_growth: userGrowth,
      monthly_revenue: monthlyRevenue,
    };
  }

  async getUsers() {
    const rows = await User.findAll({
      attributes: SAFE_USER_ATTRIBUTES,
      order: [['created_at', 'DESC']],
    });
    return rows.map(toPlain);
  }

  async getArtists() {
    const artists = await Artist.findAll({
      attributes: ['id', 'name', 'avatar_url', 'is_verified', 'user_id', 'created_at', 'updated_at'],
      order: [
        ['created_at', 'DESC'],
        ['id', 'ASC'],
      ],
    });
    const plainArtists = artists.map(toPlain);
    const artistIds = plainArtists.map((a) => a.id);
    const followRows = artistIds.length
      ? await UserFollowArtist.findAll({
          where: { artist_id: { [Op.in]: artistIds } },
          attributes: ['artist_id'],
        })
      : [];

    const countByArtist = new Map();
    for (const f of followRows) {
      countByArtist.set(f.artist_id, (countByArtist.get(f.artist_id) || 0) + 1);
    }

    return plainArtists.map((artist) => {
      const followers = countByArtist.get(artist.id) || 0;
      return {
        ...artist,
        username: toUsername(artist.name),
        followers,
        followers_count: followers,
      };
    });
  }

  async deleteUser(id) {
    if (!isUuid(id)) {
      throw new NotFoundException(`User with id "${id}" not found`);
    }

    const deletedCount = await User.destroy({ where: { id } });
    if (deletedCount === 0) {
      throw new NotFoundException(`User with id "${id}" not found`);
    }

    return { success: true, message: 'User deleted' };
  }

  async updateUserRole(id, { role, is_verified, isVerified } = {}, { actorId = null } = {}) {
    if (!isUuid(id)) {
      throw new NotFoundException(`User with id "${id}" not found`);
    }

    const normalizedRole =
      role !== undefined && role !== null ? String(role).trim().toLowerCase() : undefined;

    if (normalizedRole !== undefined && !VALID_ROLES.includes(normalizedRole)) {
      throw new BadRequestException(`Invalid role "${role}"`);
    }

    const verified =
      is_verified !== undefined
        ? is_verified
        : isVerified !== undefined
          ? isVerified
          : undefined;

    const user = await User.findByPk(id, { attributes: SAFE_USER_ATTRIBUTES });
    if (!user) {
      throw new NotFoundException(`User with id "${id}" not found`);
    }

    const previousRole = user.role || 'listener';
    const isRoleChanging = normalizedRole !== undefined && normalizedRole !== previousRole;

    if (isRoleChanging && actorId && actorId === user.id) {
      throw new ForbiddenException('You cannot change your own role');
    }

    if (isRoleChanging && previousRole === 'admin' && normalizedRole !== 'admin') {
      const adminCount = await User.count({ where: { role: 'admin' } });
      if (adminCount <= 1) {
        throw new BadRequestException('Cannot demote the last remaining administrator');
      }
    }

    const patch = { updated_at: new Date() };
    if (normalizedRole !== undefined) patch.role = normalizedRole;
    if (verified !== undefined) patch.is_verified = Boolean(verified);

    const updated = await withOrmTransaction(async (transaction) => {
      const saved = await user.update(patch, { transaction });
      if (isRoleChanging && previousRole === 'moderator' && normalizedRole !== 'moderator') {
        await UserPermission.destroy({ where: { user_id: user.id }, transaction }).catch(() => {});
      }
      return saved;
    });

    if (isRoleChanging) {
      await this.rbacService.invalidateUserPermissions(user.id).catch(() => {});
    }

    return {
      ...toPlain(updated),
      previous_role: previousRole,
    };
  }

  async deleteArtist(id) {
    if (!isUuid(id)) {
      throw new NotFoundException(`Artist with id "${id}" not found`);
    }

    const deletedCount = await Artist.destroy({ where: { id } });
    if (!deletedCount) {
      throw new NotFoundException(`Artist with id "${id}" not found`);
    }

    return { success: true, message: 'Artist deleted' };
  }

  async grantUserPremium(userId, { billingInterval = 'monthly', actorId = null } = {}) {
    if (!isUuid(userId)) {
      throw new NotFoundException(`User with id "${userId}" not found`);
    }

    const targetUser = await User.findByPk(userId, {
      attributes: ['id', 'username', 'is_premium'],
    });
    if (!targetUser) {
      throw new NotFoundException(`User with id "${userId}" not found`);
    }

    const normalizedInterval =
      String(billingInterval || 'monthly').toLowerCase() === 'yearly' ? 'yearly' : 'monthly';
    const planCode = normalizedInterval === 'yearly' ? 'premium_yearly' : 'premium_monthly';

    const plans = await SubscriptionPlan.findAll({
      where: { [Op.or]: [{ code: planCode }, { plan_type: 'premium' }] },
      attributes: ['id', 'code', 'name', 'currency', 'duration_months'],
    });
    const plan = plans.find((p) => p.code === planCode) || plans[0] || null;
    if (!plan) {
      throw new BadRequestException('Premium subscription plan is not configured');
    }

    const now = new Date();
    const endDate = new Date(now);
    if (normalizedInterval === 'yearly') {
      endDate.setUTCFullYear(endDate.getUTCFullYear() + 1);
    } else {
      endDate.setUTCMonth(endDate.getUTCMonth() + 1);
    }

    const subscription = await withOrmTransaction(async (transaction) => {
      await UserSubscription.update(
        { status: 'Expired', auto_renew: false, updated_at: now },
        { where: { user_id: userId, status: 'Active' }, transaction },
      );

      const createdSub = await UserSubscription.create(
        {
          user_id: userId,
          plan_id: plan.id,
          status: 'Active',
          billing_interval: normalizedInterval,
          amount: 0,
          currency: plan.currency || 'VND',
          auto_renew: false,
          start_date: now,
          end_date: endDate,
          next_billing_date: null,
        },
        { transaction },
      );

      await SubscriptionHistory.create(
        {
          subscription_id: createdSub.id,
          user_id: userId,
          plan_id: plan.id,
          event_type: 'admin_granted',
          previous_status: 'Free',
          new_status: 'Active',
          metadata: { grantedBy: actorId, billingInterval: normalizedInterval, endDate },
        },
        { transaction },
      );

      await User.update(
        { is_premium: true, updated_at: now },
        { where: { id: userId }, transaction },
      );

      return toPlain(createdSub);
    });

    return {
      success: true,
      user_id: userId,
      username: targetUser.username,
      is_premium: true,
      billing_interval: normalizedInterval,
      subscription,
    };
  }

  async revokeUserPremium(userId, { reason = '', actorId = null } = {}) {
    if (!isUuid(userId)) {
      throw new NotFoundException(`User with id "${userId}" not found`);
    }

    const targetUser = await User.findByPk(userId, {
      attributes: ['id', 'username', 'is_premium'],
    });
    if (!targetUser) {
      throw new NotFoundException(`User with id "${userId}" not found`);
    }

    const revokeReason = String(reason || '').trim() || 'Revoked by administrator';
    const now = new Date();

    await withOrmTransaction(async (transaction) => {
      const activeSubs = await UserSubscription.findAll({
        where: { user_id: userId, status: { [Op.in]: ['Active', 'Cancelled'] } },
        transaction,
      });

      for (const sub of activeSubs) {
        const nextEndDate = sub.end_date && new Date(sub.end_date) < now ? sub.end_date : now;
        await sub.update(
          {
            status: 'Suspended',
            auto_renew: false,
            suspended_at: now,
            suspension_reason: revokeReason,
            end_date: nextEndDate,
            updated_at: now,
          },
          { transaction },
        );

        await SubscriptionHistory.create(
          {
            subscription_id: sub.id,
            user_id: userId,
            plan_id: sub.plan_id,
            event_type: 'admin_revoked',
            previous_status: 'Active',
            new_status: 'Suspended',
            metadata: { revokedBy: actorId, reason: revokeReason },
          },
          { transaction },
        );
      }

      await User.update(
        { is_premium: false, updated_at: now },
        { where: { id: userId }, transaction },
      );
    });

    return {
      success: true,
      user_id: userId,
      username: targetUser.username,
      is_premium: false,
    };
  }

  async deleteTrack(id) {
    if (!isUuid(id)) {
      throw new NotFoundException(`Track with id "${id}" not found`);
    }

    const deletedCount = await Track.destroy({ where: { id } });
    if (!deletedCount) {
      throw new NotFoundException(`Track with id "${id}" not found`);
    }

    return { success: true, message: 'Track deleted' };
  }

  async getModerationQueue() {
    return [];
  }

  async handleModerationAction(actionData) {
    return {
      success: true,
      action: actionData.action || 'approved',
      id: actionData.id,
    };
  }

  async _ensureArtistApplicationsTable() {
    await ArtistApplication.sync();
  }

  async getArtistApplications(statusFilter = 'all') {
    const allowed = ['pending', 'approved', 'rejected'];
    const normalized = String(statusFilter || 'all').toLowerCase();
    const where = allowed.includes(normalized) ? { status: normalized } : {};

    const load = () =>
      ArtistApplication.findAll({
        where,
        include: [
          {
            model: User,
            as: 'applicant',
            required: true,
            attributes: ['username', 'email', 'role'],
            include: [{ model: Profile, as: 'profile', attributes: ['name', 'avatar_url'] }],
          },
          {
            model: User,
            as: 'reviewer',
            required: false,
            attributes: ['username'],
          },
        ],
        order: [['created_at', 'DESC']],
      });

    let rows;
    try {
      rows = await load();
    } catch (err) {
      const pgCode = err?.original?.code || err?.parent?.code || err?.code;
      if (pgCode === '42P01') {
        await this._ensureArtistApplicationsTable();
        rows = await load();
      } else {
        throw err;
      }
    }

    const mapped = rows.map((m) => {
      const row = toPlain(m);
      const applicantAvatar = row.applicant?.profile?.avatar_url || null;
      return {
        id: row.id,
        user_id: row.user_id,
        stage_name: row.stage_name,
        bio: row.bio,
        genre: row.genre,
        portfolio_url: row.portfolio_url,
        avatar_url: row.avatar_url
          ? resolveStoredAvatar(row.stage_name, row.avatar_url)
          : applicantAvatar,
        status: row.status,
        reviewer_id: row.reviewer_id,
        review_notes: row.review_notes,
        reviewed_at: row.reviewed_at,
        created_at: row.created_at,
        updated_at: row.updated_at,
        applicant_username: row.applicant?.username || null,
        applicant_email: row.applicant?.email || null,
        applicant_role: row.applicant?.role || null,
        applicant_name: row.applicant?.profile?.name || null,
        applicant_avatar_url: applicantAvatar,
        reviewer_username: row.reviewer?.username || null,
      };
    });

    mapped.sort((a, b) => {
      const pa = a.status === 'pending' ? 0 : 1;
      const pb = b.status === 'pending' ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return new Date(b.created_at) - new Date(a.created_at);
    });

    return mapped;
  }

  async reviewArtistApplication(applicationId, reviewerId, { action, review_notes, reviewNotes } = {}) {
    if (!isUuid(applicationId)) {
      throw new NotFoundException('Artist application not found');
    }

    const rawAction = String(action || '').toLowerCase().trim();
    const nextStatus =
      rawAction === 'approve' || rawAction === 'approved'
        ? 'approved'
        : rawAction === 'reject' || rawAction === 'rejected'
          ? 'rejected'
          : null;

    if (!nextStatus) {
      throw new BadRequestException('Action must be "approve" or "reject"');
    }

    const notes = String(review_notes ?? reviewNotes ?? '').trim().slice(0, 1000) || null;

    return withOrmTransaction(async (transaction) => {
      const appModel = await ArtistApplication.findByPk(applicationId, {
        include: [
          {
            model: User,
            as: 'applicant',
            required: true,
            attributes: ['id', 'role', 'username'],
            include: [{ model: Profile, as: 'profile', attributes: ['avatar_url'] }],
          },
        ],
        lock: transaction.LOCK.UPDATE,
        transaction,
      });

      if (!appModel) {
        throw new NotFoundException('Artist application not found');
      }
      const application = toPlain(appModel);
      const profileAvatarUrl = application.applicant?.profile?.avatar_url || null;

      if (application.status !== 'pending') {
        throw new ConflictException(
          `Application has already been ${application.status}`,
        );
      }

      const now = new Date();
      const updatedAppModel = await appModel.update(
        {
          status: nextStatus,
          reviewer_id: isUuid(reviewerId) ? reviewerId : null,
          review_notes: notes,
          reviewed_at: now,
          updated_at: now,
        },
        { transaction },
      );

      let artistRecord = null;

      if (nextStatus === 'approved') {
        await User.update(
          { role: 'artist', updated_at: now },
          { where: { id: application.user_id, role: 'listener' }, transaction },
        );

        const existingArtist = await Artist.findOne({
          where: { user_id: application.user_id },
          transaction,
        });

        if (existingArtist) {
          const patch = {
            name: application.stage_name,
            is_verified: true,
            updated_at: now,
          };
          if (application.bio) patch.bio = application.bio;
          if (application.genre) patch.genre = application.genre;
          const nextAvatar = application.avatar_url || profileAvatarUrl || null;
          if (nextAvatar) patch.avatar_url = nextAvatar;
          const updatedArtist = await existingArtist.update(patch, { transaction });
          artistRecord = toPlain(updatedArtist);
        } else {
          const artistId = crypto.randomUUID();
          let avatarUrl = application.avatar_url || profileAvatarUrl || null;
          if (!avatarUrl) {
            const sourceAvatar = await resolveArtistAvatar(application.stage_name);
            avatarUrl = sourceAvatar;
            try {
              avatarUrl = await uploadArtistAvatar(artistId, sourceAvatar);
            } catch (err) {
              console.warn('[admin] Artist avatar upload fallback:', err.message);
            }
          }

          const insertedArtist = await Artist.create(
            {
              id: artistId,
              user_id: application.user_id,
              name: application.stage_name,
              avatar_url: avatarUrl,
              bio: application.bio || null,
              genre: application.genre || null,
              is_verified: true,
            },
            { transaction },
          );
          artistRecord = toPlain(insertedArtist);
        }

        if (artistRecord?.avatar_url) {
          const [profile, created] = await Profile.findOrCreate({
            where: { user_id: application.user_id },
            defaults: {
              user_id: application.user_id,
              name: application.stage_name,
              avatar_url: artistRecord.avatar_url,
            },
            transaction,
          });
          if (!created) {
            await profile.update(
              { avatar_url: artistRecord.avatar_url, updated_at: now },
              { transaction },
            );
          }
        }
      }

      return {
        application: toPlain(updatedAppModel),
        artist: artistRecord,
        message:
          nextStatus === 'approved'
            ? `Approved "${application.stage_name}" as an artist.`
            : `Rejected artist application for "${application.stage_name}".`,
      };
    });
  }

  async getCatalog() {
    const [users, artists, tracksCount] = await Promise.all([
      this.getUsers(),
      this.getArtists(),
      Track.count(),
    ]);

    return {
      users,
      artists,
      tracks_count: Number(tracksCount || 0),
    };
  }
}
