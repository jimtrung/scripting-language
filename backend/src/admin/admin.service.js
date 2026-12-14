import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import crypto from 'crypto';
import { query, withTransaction, isUuid } from '../database/pool';
import { computeDelta } from './admin-analytics.service';
import {
  resolveArtistAvatar,
  resolveStoredAvatar,
  uploadArtistAvatar,
} from '../artist/artist-image';

const VALID_ROLES = ['listener', 'artist', 'admin', 'moderator'];

const USER_FIELDS = `
  id, username, email, role, provider, token,
  is_verified, is_premium, created_at, updated_at
`;

function toUsername(name) {
  return (name || 'artist').toLowerCase().replace(/[^a-z0-9]/g, '') || 'artist';
}

@Injectable()
export class AdminService {
  async getStats() {
    const [users, artists, tracks] = await Promise.all([
      query('SELECT count(*)::int AS count FROM users'),
      query('SELECT count(*)::int AS count FROM artists'),
      query('SELECT count(*)::int AS count FROM tracks'),
    ]);

    let totalRevenue = 0;
    let revenueGrowth = 0;
    let userGrowth = 0;
    let monthlyRevenue = [];

    try {
      const [revTotalRes, revWindowRes, userWindowRes, monthlyRes] = await Promise.all([
        query(
          `SELECT COALESCE(SUM(amount - COALESCE(refunded_amount, 0)), 0)::numeric AS total
           FROM payments
           WHERE status IN ('Succeeded', 'PartiallyRefunded')`,
        ),
        query(
          `SELECT
             COALESCE(SUM(CASE WHEN paid_at >= now() - interval '30 days' THEN amount - COALESCE(refunded_amount, 0) ELSE 0 END), 0)::numeric AS current_30d,
             COALESCE(SUM(CASE WHEN paid_at >= now() - interval '60 days' AND paid_at < now() - interval '30 days' THEN amount - COALESCE(refunded_amount, 0) ELSE 0 END), 0)::numeric AS prev_30d
           FROM payments
           WHERE status IN ('Succeeded', 'PartiallyRefunded')`,
        ),
        query(
          `SELECT
             COUNT(*) FILTER (WHERE created_at >= now() - interval '30 days')::int AS current_30d,
             COUNT(*) FILTER (WHERE created_at >= now() - interval '60 days' AND created_at < now() - interval '30 days')::int AS prev_30d
           FROM users`,
        ),
        query(
          `SELECT
             to_char(date_trunc('month', paid_at), 'Mon YYYY') AS month,
             COALESCE(SUM(amount - COALESCE(refunded_amount, 0)), 0)::numeric AS amount,
             date_trunc('month', paid_at) AS month_start
           FROM payments
           WHERE status IN ('Succeeded', 'PartiallyRefunded')
             AND paid_at >= date_trunc('month', now()) - interval '5 months'
           GROUP BY date_trunc('month', paid_at)
           ORDER BY month_start ASC`,
        ),
      ]);

      totalRevenue = Number(revTotalRes.rows[0]?.total || 0);

      const curRev = Number(revWindowRes.rows[0]?.current_30d || 0);
      const prevRev = Number(revWindowRes.rows[0]?.prev_30d || 0);
      revenueGrowth = computeDelta(curRev, prevRev).change_percent;

      const curUsers = Number(userWindowRes.rows[0]?.current_30d || 0);
      const prevUsers = Number(userWindowRes.rows[0]?.prev_30d || 0);
      userGrowth = computeDelta(curUsers, prevUsers).change_percent;

      monthlyRevenue = monthlyRes.rows.map((r) => ({
        month: r.month,
        amount: Number(r.amount || 0),
      }));
    } catch {
      // If payments table is absent in minimal test schemas, return zeroes instead of fake data
    }

    return {
      total_users: users.rows[0].count,
      total_artists: artists.rows[0].count,
      total_tracks: tracks.rows[0].count,
      total_revenue: totalRevenue,
      revenue_growth: revenueGrowth,
      user_growth: userGrowth,
      monthly_revenue: monthlyRevenue,
    };
  }

  async getUsers() {
    const result = await query(
      `SELECT ${USER_FIELDS} FROM users ORDER BY created_at DESC`,
    );
    return result.rows;
  }

  async getArtists() {
    const result = await query(
      `SELECT a.id, a.name, a.avatar_url, a.is_verified,
              a.user_id, a.created_at, a.updated_at,
              count(f.user_id)::int AS followers
       FROM artists a
       LEFT JOIN user_follow_artists f ON f.artist_id = a.id
       GROUP BY a.id
       ORDER BY a.created_at DESC, a.id ASC`,
    );

    return result.rows.map((artist) => ({
      ...artist,
      username: toUsername(artist.name),
      followers: artist.followers,
      followers_count: artist.followers,
    }));
  }

  async deleteUser(id) {
    if (!isUuid(id)) {
      throw new NotFoundException(`User with id "${id}" not found`);
    }

    const result = await query('DELETE FROM users WHERE id = $1', [id]);

    if (result.rowCount === 0) {
      throw new NotFoundException(`User with id "${id}" not found`);
    }

    return { success: true, message: 'User deleted' };
  }

  async updateUserRole(id, { role, is_verified, isVerified } = {}) {
    if (!isUuid(id)) {
      throw new NotFoundException(`User with id "${id}" not found`);
    }

    if (role !== undefined && !VALID_ROLES.includes(role)) {
      throw new BadRequestException(`Invalid role "${role}"`);
    }

    const verified =
      is_verified !== undefined
        ? is_verified
        : isVerified !== undefined
          ? isVerified
          : undefined;

    const result = await query(
      `UPDATE users
       SET role = COALESCE($2, role),
           is_verified = COALESCE($3::boolean, is_verified),
           updated_at = now()
       WHERE id = $1
       RETURNING ${USER_FIELDS}`,
      [id, role ?? null, verified ?? null],
    );

    if (!result.rows[0]) {
      throw new NotFoundException(`User with id "${id}" not found`);
    }

    return result.rows[0];
  }

  async deleteArtist(id) {
    if (!isUuid(id)) {
      throw new NotFoundException(`Artist with id "${id}" not found`);
    }

    const result = await query('DELETE FROM artists WHERE id = $1', [id]);

    if (!result.rowCount) {
      throw new NotFoundException(`Artist with id "${id}" not found`);
    }

    return { success: true, message: 'Artist deleted' };
  }

  async grantUserPremium(userId, { billingInterval = 'monthly', actorId = null } = {}) {
    if (!isUuid(userId)) {
      throw new NotFoundException(`User with id "${userId}" not found`);
    }

    const userRes = await query('SELECT id, username, is_premium FROM users WHERE id = $1', [
      userId,
    ]);
    const targetUser = userRes.rows[0];
    if (!targetUser) {
      throw new NotFoundException(`User with id "${userId}" not found`);
    }

    const normalizedInterval =
      String(billingInterval || 'monthly').toLowerCase() === 'yearly' ? 'yearly' : 'monthly';
    const planCode = normalizedInterval === 'yearly' ? 'premium_yearly' : 'premium_monthly';

    const planRes = await query(
      `SELECT id, code, name, currency, duration_months
       FROM subscription_plans
       WHERE code = $1 OR plan_type = 'premium'
       ORDER BY CASE WHEN code = $1 THEN 0 ELSE 1 END
       LIMIT 1`,
      [planCode],
    );
    const plan = planRes.rows[0];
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

    const subscription = await withTransaction(async (client) => {
      await client.query(
        `UPDATE user_subscriptions
         SET status = 'Expired', auto_renew = FALSE, updated_at = now()
         WHERE user_id = $1 AND status = 'Active'`,
        [userId],
      );

      const subRes = await client.query(
        `INSERT INTO user_subscriptions (
           user_id, plan_id, status, billing_interval, amount, currency,
           auto_renew, start_date, end_date, next_billing_date
         )
         VALUES ($1, $2, 'Active', $3, 0, $4, FALSE, $5, $6, NULL)
         RETURNING *`,
        [userId, plan.id, normalizedInterval, plan.currency || 'VND', now, endDate],
      );
      const createdSub = subRes.rows[0];

      await client.query(
        `INSERT INTO subscription_history (
           subscription_id, user_id, plan_id, event_type, previous_status, new_status, metadata
         )
         VALUES ($1, $2, $3, 'admin_granted', 'Free', 'Active', $4)`,
        [
          createdSub.id,
          userId,
          plan.id,
          JSON.stringify({ grantedBy: actorId, billingInterval: normalizedInterval, endDate }),
        ],
      );

      await client.query(
        'UPDATE users SET is_premium = TRUE, updated_at = now() WHERE id = $1',
        [userId],
      );

      return createdSub;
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

    const userRes = await query('SELECT id, username, is_premium FROM users WHERE id = $1', [
      userId,
    ]);
    const targetUser = userRes.rows[0];
    if (!targetUser) {
      throw new NotFoundException(`User with id "${userId}" not found`);
    }

    const revokeReason = String(reason || '').trim() || 'Revoked by administrator';

    await withTransaction(async (client) => {
      const revokedSubs = await client.query(
        `UPDATE user_subscriptions
         SET status = 'Suspended',
             auto_renew = FALSE,
             suspended_at = now(),
             suspension_reason = $2,
             end_date = LEAST(COALESCE(end_date, now()), now()),
             updated_at = now()
         WHERE user_id = $1 AND status IN ('Active', 'Cancelled')
         RETURNING id, plan_id, status`,
        [userId, revokeReason],
      );

      for (const sub of revokedSubs.rows) {
        await client.query(
          `INSERT INTO subscription_history (
             subscription_id, user_id, plan_id, event_type, previous_status, new_status, metadata
           )
           VALUES ($1, $2, $3, 'admin_revoked', 'Active', 'Suspended', $4)`,
          [
            sub.id,
            userId,
            sub.plan_id,
            JSON.stringify({ revokedBy: actorId, reason: revokeReason }),
          ],
        );
      }

      await client.query(
        'UPDATE users SET is_premium = FALSE, updated_at = now() WHERE id = $1',
        [userId],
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

    const result = await query('DELETE FROM tracks WHERE id = $1', [id]);

    if (!result.rowCount) {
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
    await query(`
      CREATE TABLE IF NOT EXISTS artist_applications (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        stage_name TEXT NOT NULL,
        bio TEXT NOT NULL DEFAULT '',
        genre TEXT NOT NULL DEFAULT '',
        portfolio_url TEXT,
        avatar_url TEXT,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
        reviewer_id UUID REFERENCES users(id) ON DELETE SET NULL,
        review_notes TEXT,
        reviewed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `);
  }

  async getArtistApplications(statusFilter = 'all') {
    const allowed = ['pending', 'approved', 'rejected'];
    const normalized = String(statusFilter || 'all').toLowerCase();
    const hasFilter = allowed.includes(normalized);

    const sql = `SELECT aa.id, aa.user_id, aa.stage_name, aa.bio, aa.genre,
              aa.portfolio_url, aa.avatar_url, aa.status,
              aa.reviewer_id, aa.review_notes, aa.reviewed_at,
              aa.created_at, aa.updated_at,
              u.username AS applicant_username,
              u.email AS applicant_email,
              u.role AS applicant_role,
              p.name AS applicant_name,
              p.avatar_url AS applicant_avatar_url,
              r.username AS reviewer_username
       FROM artist_applications aa
       INNER JOIN users u ON u.id = aa.user_id
       LEFT JOIN profiles p ON p.user_id = aa.user_id
       LEFT JOIN users r ON r.id = aa.reviewer_id
       ${hasFilter ? 'WHERE aa.status = $1' : ''}
       ORDER BY
         CASE WHEN aa.status = 'pending' THEN 0 ELSE 1 END ASC,
         aa.created_at DESC`;
    const params = hasFilter ? [normalized] : [];

    let result;
    try {
      result = await query(sql, params);
    } catch (err) {
      if (err?.code === '42P01') {
        await this._ensureArtistApplicationsTable();
        result = await query(sql, params);
      } else {
        throw err;
      }
    }

    return result.rows.map((row) => ({
      ...row,
      avatar_url: row.avatar_url
        ? resolveStoredAvatar(row.stage_name, row.avatar_url)
        : row.applicant_avatar_url || null,
    }));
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

    return withTransaction(async (client) => {
      const appRes = await client.query(
        `SELECT aa.*, u.role AS current_role, u.username AS applicant_username,
                p.avatar_url AS profile_avatar_url
         FROM artist_applications aa
         INNER JOIN users u ON u.id = aa.user_id
         LEFT JOIN profiles p ON p.user_id = aa.user_id
         WHERE aa.id = $1
         FOR UPDATE OF aa`,
        [applicationId],
      );

      const application = appRes.rows[0];
      if (!application) {
        throw new NotFoundException('Artist application not found');
      }

      if (application.status !== 'pending') {
        throw new ConflictException(
          `Application has already been ${application.status}`,
        );
      }

      const updatedAppRes = await client.query(
        `UPDATE artist_applications
         SET status = $2,
             reviewer_id = $3,
             review_notes = $4,
             reviewed_at = now(),
             updated_at = now()
         WHERE id = $1
         RETURNING *`,
        [applicationId, nextStatus, isUuid(reviewerId) ? reviewerId : null, notes],
      );

      let artistRecord = null;

      if (nextStatus === 'approved') {
        // Promote listener to artist (preserve admin/moderator privileges if higher)
        await client.query(
          `UPDATE users
           SET role = CASE WHEN role = 'listener' THEN 'artist'::role_type ELSE role END,
               updated_at = now()
           WHERE id = $1`,
          [application.user_id],
        );

        const existingArtistRes = await client.query(
          'SELECT id, name, avatar_url, bio, genre, is_verified, user_id FROM artists WHERE user_id = $1 LIMIT 1',
          [application.user_id],
        );

        if (existingArtistRes.rows[0]) {
          const existing = existingArtistRes.rows[0];
          const updatedArtist = await client.query(
            `UPDATE artists
             SET name = $2,
                 bio = COALESCE($3, bio),
                 genre = COALESCE($4, genre),
                 avatar_url = COALESCE($5, avatar_url),
                 is_verified = TRUE,
                 updated_at = now()
             WHERE id = $1
             RETURNING id, name, avatar_url, bio, genre, is_verified, user_id, created_at, updated_at`,
            [
              existing.id,
              application.stage_name,
              application.bio || null,
              application.genre || null,
              application.avatar_url || application.profile_avatar_url || null,
            ],
          );
          artistRecord = updatedArtist.rows[0];
        } else {
          const artistId = crypto.randomUUID();
          let avatarUrl = application.avatar_url || application.profile_avatar_url || null;
          if (!avatarUrl) {
            const sourceAvatar = await resolveArtistAvatar(application.stage_name);
            avatarUrl = sourceAvatar;
            try {
              avatarUrl = await uploadArtistAvatar(artistId, sourceAvatar);
            } catch (err) {
              console.warn('[admin] Artist avatar upload fallback:', err.message);
            }
          }

          const insertedArtist = await client.query(
            `INSERT INTO artists (id, user_id, name, avatar_url, bio, genre, is_verified)
             VALUES ($1, $2, $3, $4, $5, $6, TRUE)
             RETURNING id, name, avatar_url, bio, genre, is_verified, user_id, created_at, updated_at`,
            [
              artistId,
              application.user_id,
              application.stage_name,
              avatarUrl,
              application.bio || null,
              application.genre || null,
            ],
          );
          artistRecord = insertedArtist.rows[0];
        }

        if (artistRecord?.avatar_url) {
          await client.query(
            `INSERT INTO profiles (user_id, name, avatar_url)
             VALUES ($1, $2, $3)
             ON CONFLICT (user_id) DO UPDATE
             SET avatar_url = EXCLUDED.avatar_url,
                 updated_at = now()`,
            [application.user_id, application.stage_name, artistRecord.avatar_url],
          );
        }
      }

      return {
        application: updatedAppRes.rows[0],
        artist: artistRecord,
        message:
          nextStatus === 'approved'
            ? `Approved "${application.stage_name}" as an artist.`
            : `Rejected artist application for "${application.stage_name}".`,
      };
    });
  }

  async getCatalog() {
    const [users, artists, tracks] = await Promise.all([
      this.getUsers(),
      this.getArtists(),
      query('SELECT count(*)::int AS count FROM tracks'),
    ]);

    return {
      users,
      artists,
      tracks_count: tracks.rows[0].count,
    };
  }
}
