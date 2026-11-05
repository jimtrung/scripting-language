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

@Injectable()
export class AdminService {
  constructor() {
    this.artists = new Map([
      [
        'a-1',
        {
          id: 'a-1',
          name: 'The Sonic Waves',
          username: 'sonicwaves',
          avatar_url: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4',
          is_verified: true,
          followers_count: 1420,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ],
      [
        'a-2',
        {
          id: 'a-2',
          name: 'Echo Horizon',
          username: 'echohorizon',
          avatar_url: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745',
          is_verified: true,
          followers_count: 980,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ],
    ]);

    this.tracks = new Map();
  }

  async getStats() {
    const usersCount = await query('SELECT count(*)::int AS count FROM users');

    return {
      total_users: usersCount.rows[0].count,
      total_artists: this.artists.size + 24,
      total_tracks: 1250,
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
    return Array.from(this.artists.values());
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
    this.artists.delete(id);
    return { success: true, message: 'Artist deleted' };
  }

  async deleteTrack(id) {
    this.tracks.delete(id);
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
    return {
      users: await this.getUsers(),
      artists: Array.from(this.artists.values()),
      tracks_count: 1250,
      albums_count: 310,
    };
  }
}
