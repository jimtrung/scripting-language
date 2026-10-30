import { Injectable, NotFoundException } from '@nestjs/common';
import crypto from 'crypto';

@Injectable()
export class AdminService {
  constructor() {
    this.users = new Map([
      [
        'u-1',
        {
          id: 'u-1',
          username: 'john_doe',
          email: 'john@example.com',
          role: 'listener',
          provider: 'local',
          is_verified: true,
          is_premium: false,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ],
      [
        'u-2',
        {
          id: 'u-2',
          username: 'artist_jane',
          email: 'jane@example.com',
          role: 'artist',
          provider: 'local',
          is_verified: true,
          is_premium: true,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ],
    ]);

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
    return {
      total_users: this.users.size + 150,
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
    return Array.from(this.users.values());
  }

  async getArtists() {
    return Array.from(this.artists.values());
  }

  async deleteUser(id) {
    if (!this.users.has(id)) {
      throw new NotFoundException(`User with id "${id}" not found`);
    }
    this.users.delete(id);
    return { success: true, message: 'User deleted' };
  }

  async updateUserRole(id, { role, is_verified, isVerified }) {
    let user = this.users.get(id);
    if (!user) {
      user = {
        id,
        username: `user_${id.slice(0, 5)}`,
        email: `user_${id.slice(0, 5)}@example.com`,
        role: role || 'listener',
        provider: 'local',
        is_verified: is_verified ?? isVerified ?? false,
        is_premium: false,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      this.users.set(id, user);
      return user;
    }

    if (role !== undefined) user.role = role;
    if (is_verified !== undefined) user.is_verified = is_verified;
    if (isVerified !== undefined) user.is_verified = isVerified;
    user.updated_at = new Date().toISOString();

    this.users.set(id, user);
    return user;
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
      users: Array.from(this.users.values()),
      artists: Array.from(this.artists.values()),
      tracks_count: 1250,
      albums_count: 310,
    };
  }
}

