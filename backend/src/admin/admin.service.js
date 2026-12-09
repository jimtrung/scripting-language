import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { query, isUuid } from '../database/pool';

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

    return {
      total_users: users.rows[0].count,
      total_artists: artists.rows[0].count,
      total_tracks: tracks.rows[0].count,
      total_revenue: 84500,
      revenue_growth: 14.8,
      user_growth: 9.2,
      monthly_revenue: [
        { month: 'Jan', amount: 9800 },
        { month: 'Feb', amount: 11200 },
        { month: 'Mar', amount: 12400 },
        { month: 'Apr', amount: 14100 },
        { month: 'May', amount: 16800 },
        { month: 'Jun', amount: 20200 },
      ],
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
    return [
      {
        id: 'mod-1',
        type: 'track',
        title: 'Copyright Review Song',
        artist: 'Unknown Artist',
        reason: 'Reported for duplicate copyright sample',
        status: 'pending',
      },
    ];
  }

  async handleModerationAction(actionData) {
    return {
      success: true,
      action: actionData.action || 'approved',
      id: actionData.id,
    };
  }

  async getCatalog() {
    const [users, artists, tracks, albums] = await Promise.all([
      this.getUsers(),
      this.getArtists(),
      query('SELECT count(*)::int AS count FROM tracks'),
      query('SELECT count(*)::int AS count FROM albums'),
    ]);

    return {
      users,
      artists,
      tracks_count: tracks.rows[0].count,
      albums_count: albums.rows[0].count,
    };
  }
}
