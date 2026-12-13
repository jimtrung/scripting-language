import {
  Injectable,
  NotFoundException,
  ConflictException,
  UnauthorizedException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import crypto from 'crypto';
import { query, isUuid } from '../database/pool';
import {
  resolveArtistAvatar,
  resolveStoredAvatar,
  uploadArtistAvatar,
} from './artist-image';
import { isSafeMediaUrl } from '../security/file-validation';

const ARTIST_FIELDS = `
  id, name, avatar_url, bio, genre, is_verified, user_id, created_at, updated_at
`;

const DEFAULT_TRACK_COVER =
  'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4';

function toUsername(name) {
  return (name || 'artist').toLowerCase().replace(/[^a-z0-9]/g, '') || 'artist';
}

function toArtistDTO(row) {
  const name = row.name || 'Artist';

  return {
    id: row.id,
    name,
    username: toUsername(name),
    avatar_url: resolveStoredAvatar(name, row.avatar_url),
    bio: row.bio || '',
    genre: row.genre || '',
    is_verified: Boolean(row.is_verified),
    user_id: row.user_id || null,
    followers_count:
      row.followers_count !== undefined ? Number(row.followers_count) : undefined,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function isValidHttpUrl(value) {
  if (!value) return true;
  try {
    const parsed = new URL(String(value));
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

@Injectable()
export class ArtistService {
  async onModuleInit() {
    try {
      await query(`
        ALTER TABLE artists
          ADD COLUMN IF NOT EXISTS bio TEXT,
          ADD COLUMN IF NOT EXISTS genre TEXT;
      `);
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
      await query(`
        CREATE INDEX IF NOT EXISTS idx_artist_applications_user_id
          ON artist_applications (user_id, created_at DESC);
      `);
      await query(`
        CREATE INDEX IF NOT EXISTS idx_artist_applications_status
          ON artist_applications (status, created_at DESC);
      `);
      await query(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_artist_applications_one_pending_per_user
          ON artist_applications (user_id)
          WHERE status = 'pending';
      `);
    } catch (err) {
      console.warn('[ArtistService] Could not ensure artist_applications schema:', err.message);
    }
  }

  // ----------------------------------------------------
  // Artist Registration Applications
  // ----------------------------------------------------
  async submitApplication(userId, data = {}) {
    if (!isUuid(userId)) {
      throw new UnauthorizedException('Authentication is required');
    }

    const userRes = await query(
      'SELECT id, username, role FROM users WHERE id = $1',
      [userId],
    );
    const user = userRes.rows[0];
    if (!user) {
      throw new UnauthorizedException('User account not found');
    }

    if (user.role === 'artist') {
      throw new ConflictException('You are already registered as an artist');
    }

    if (user.role !== 'listener') {
      throw new ForbiddenException(
        'Only listener accounts can apply to become an artist',
      );
    }

    const existingPending = await query(
      `SELECT id FROM artist_applications
       WHERE user_id = $1 AND status = 'pending'
       LIMIT 1`,
      [userId],
    );
    if (existingPending.rowCount > 0) {
      throw new ConflictException(
        'You already have a pending artist application under review',
      );
    }

    const stageName = String(data.stage_name ?? data.stageName ?? '').trim();
    if (stageName.length < 2 || stageName.length > 80) {
      throw new BadRequestException(
        'Stage name must be between 2 and 80 characters',
      );
    }

    const bio = String(data.bio ?? '').trim().slice(0, 1000);
    const genre = String(data.genre ?? '').trim().slice(0, 60);
    const portfolioUrl =
      String(data.portfolio_url ?? data.portfolioUrl ?? '').trim() || null;
    const avatarUrl =
      String(data.avatar_url ?? data.avatarUrl ?? '').trim() || null;

    if (portfolioUrl && !isValidHttpUrl(portfolioUrl)) {
      throw new BadRequestException(
        'Portfolio URL must be a valid http or https link',
      );
    }
    if (avatarUrl && !isSafeMediaUrl(avatarUrl)) {
      throw new BadRequestException('Invalid avatar URL');
    }

    const inserted = await query(
      `INSERT INTO artist_applications
         (user_id, stage_name, bio, genre, portfolio_url, avatar_url, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'pending')
       RETURNING *`,
      [userId, stageName, bio, genre, portfolioUrl, avatarUrl],
    );

    return inserted.rows[0];
  }

  async getMyApplication(userId) {
    if (!isUuid(userId)) {
      throw new UnauthorizedException('Authentication is required');
    }

    const [appsRes, userRes, artistRes] = await Promise.all([
      query(
        `SELECT aa.*, r.username AS reviewer_username
         FROM artist_applications aa
         LEFT JOIN users r ON r.id = aa.reviewer_id
         WHERE aa.user_id = $1
         ORDER BY aa.created_at DESC`,
        [userId],
      ),
      query('SELECT id, username, role FROM users WHERE id = $1', [userId]),
      query(
        `SELECT a.id, a.name,
                COALESCE(NULLIF(p.avatar_url, ''), a.avatar_url) AS avatar_url,
                a.bio, a.genre, a.is_verified, a.user_id, a.created_at, a.updated_at
         FROM artists a
         LEFT JOIN profiles p ON p.user_id = a.user_id
         WHERE a.user_id = $1
         LIMIT 1`,
        [userId],
      ),
    ]);

    const user = userRes.rows[0];
    const applications = appsRes.rows;
    const latest = applications[0] || null;
    const artist = artistRes.rows[0] ? toArtistDTO(artistRes.rows[0]) : null;

    return {
      role: user?.role || 'listener',
      is_artist: user?.role === 'artist' || Boolean(artist),
      artist,
      latest_application: latest,
      applications,
    };
  }

  // ----------------------------------------------------
  // Artist Profile & Studio Helpers
  // ----------------------------------------------------
  async getOrCreateArtistForUser(userId) {
    if (!isUuid(userId)) {
      throw new UnauthorizedException('Authentication is required');
    }

    const existing = await query(
      `SELECT a.id, a.name,
              COALESCE(NULLIF(p.avatar_url, ''), a.avatar_url) AS avatar_url,
              a.bio, a.genre, a.is_verified, a.user_id, a.created_at, a.updated_at
       FROM artists a
       LEFT JOIN profiles p ON p.user_id = a.user_id
       WHERE a.user_id = $1
       LIMIT 1`,
      [userId],
    );
    if (existing.rows[0]) {
      return toArtistDTO(existing.rows[0]);
    }

    // Backfill artist record for pre-seeded artist users (e.g., artist_jane)
    const userRes = await query(
      `SELECT u.id, u.username, u.role, p.name, p.avatar_url
       FROM users u
       LEFT JOIN profiles p ON p.user_id = u.id
       WHERE u.id = $1`,
      [userId],
    );
    const user = userRes.rows[0];
    if (!user) {
      throw new NotFoundException('User not found');
    }

    const displayName = user.name || user.username || 'Artist';
    const artistId = crypto.randomUUID();
    let avatarUrl = user.avatar_url || null;
    if (!avatarUrl) {
      const sourceAvatar = await resolveArtistAvatar(displayName);
      avatarUrl = sourceAvatar;
      try {
        avatarUrl = await uploadArtistAvatar(artistId, sourceAvatar);
      } catch (err) {
        console.warn('[artist] Avatar upload fallback:', err.message);
      }
    }

    const created = await query(
      `INSERT INTO artists (id, user_id, name, avatar_url, is_verified)
       VALUES ($1, $2, $3, $4, TRUE)
       RETURNING ${ARTIST_FIELDS}`,
      [artistId, userId, displayName, avatarUrl],
    );

    return toArtistDTO(created.rows[0]);
  }

  async getArtistProfileByUser(userId) {
    const artist = await this.getOrCreateArtistForUser(userId);
    const followersRes = await query(
      'SELECT count(*)::int AS count FROM user_follow_artists WHERE artist_id = $1',
      [artist.id],
    );
    return {
      ...artist,
      followers_count: followersRes.rows[0]?.count || 0,
      role: 'artist',
    };
  }

  async updateArtistProfileByUser(userId, data = {}) {
    const artist = await this.getOrCreateArtistForUser(userId);
    const name =
      data.name !== undefined
        ? String(data.name).trim()
        : undefined;
    if (name !== undefined && (name.length < 2 || name.length > 80)) {
      throw new BadRequestException(
        'Artist name must be between 2 and 80 characters',
      );
    }

    const bio =
      data.bio !== undefined ? String(data.bio).trim().slice(0, 1000) : undefined;
    const genre =
      data.genre !== undefined ? String(data.genre).trim().slice(0, 60) : undefined;
    const avatarUrl =
      data.avatar_url !== undefined || data.avatarUrl !== undefined
        ? String(data.avatar_url ?? data.avatarUrl ?? '').trim() || null
        : undefined;

    if (avatarUrl && !isSafeMediaUrl(avatarUrl)) {
      throw new BadRequestException('Invalid avatar URL');
    }

    const updated = await query(
      `UPDATE artists
       SET name = COALESCE($2, name),
           bio = COALESCE($3, bio),
           genre = COALESCE($4, genre),
           avatar_url = COALESCE($5, avatar_url),
           updated_at = now()
       WHERE id = $1
       RETURNING ${ARTIST_FIELDS}`,
      [
        artist.id,
        name ?? null,
        bio ?? null,
        genre ?? null,
        avatarUrl ?? null,
      ],
    );

    if (avatarUrl !== undefined) {
      await query(
        `INSERT INTO profiles (user_id, name, avatar_url)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id) DO UPDATE
         SET avatar_url = EXCLUDED.avatar_url,
             updated_at = now()`,
        [userId, name ?? artist.name, avatarUrl],
      );
    }

    return toArtistDTO(updated.rows[0]);
  }

  // ----------------------------------------------------
  // Artist Stats
  // ----------------------------------------------------
  async getArtistStats(userId) {
    const artist = await this.getOrCreateArtistForUser(userId);

    const [
      followersRes,
      tracksCountRes,
      playlistsCountRes,
      playsAndLikesRes,
      topTracksRes,
      recentFollowersRes,
      monthlyPlaysRes,
    ] = await Promise.all([
      query(
        'SELECT count(*)::int AS count FROM user_follow_artists WHERE artist_id = $1',
        [artist.id],
      ),
      query(
        'SELECT count(*)::int AS count FROM tracks WHERE artist_id = $1',
        [artist.id],
      ),
      query(
        'SELECT count(*)::int AS count FROM playlists WHERE owner_id = $1',
        [userId],
      ),
      query(
        `SELECT
           COALESCE(SUM(ts.play_count), 0)::bigint AS total_plays,
           (SELECT count(*)::int
            FROM user_likes_tracks ult
            INNER JOIN tracks t2 ON t2.id = ult.track_id
            WHERE t2.artist_id = $1) AS total_likes
         FROM tracks t
         LEFT JOIN track_stats ts ON ts.track_id = t.id
         WHERE t.artist_id = $1`,
        [artist.id],
      ),
      query(
        `SELECT t.id, t.title, t.cover_url, t.audio_url, t.duration,
                t.track_number, t.is_premium_only, t.created_at,
                COALESCE(ts.play_count, 0)::int AS play_count,
                COUNT(ult.user_id)::int AS likes_count
         FROM tracks t
         LEFT JOIN track_stats ts ON ts.track_id = t.id
         LEFT JOIN user_likes_tracks ult ON ult.track_id = t.id
         WHERE t.artist_id = $1
         GROUP BY t.id, ts.play_count
         ORDER BY COALESCE(ts.play_count, 0) DESC, COUNT(ult.user_id) DESC, t.created_at DESC
         LIMIT 10`,
        [artist.id],
      ),
      query(
        `SELECT u.id, u.username,
                COALESCE(p.name, u.username) AS name,
                p.avatar_url,
                f.created_at AS followed_at
         FROM user_follow_artists f
         INNER JOIN users u ON u.id = f.user_id
         LEFT JOIN profiles p ON p.user_id = u.id
         WHERE f.artist_id = $1
         ORDER BY f.created_at DESC
         LIMIT 10`,
        [artist.id],
      ),
      query(
        `SELECT to_char(date_trunc('month', le.listened_at), 'Mon') AS month,
                date_trunc('month', le.listened_at) AS month_start,
                COUNT(*)::int AS plays
         FROM listening_events le
         INNER JOIN tracks t ON t.id = le.track_id
         WHERE t.artist_id = $1
           AND le.listened_at >= date_trunc('month', now()) - interval '5 months'
         GROUP BY date_trunc('month', le.listened_at)
         ORDER BY month_start ASC`,
        [artist.id],
      ),
    ]);

    return {
      artist,
      followers_count: followersRes.rows[0]?.count || 0,
      tracks_count: tracksCountRes.rows[0]?.count || 0,
      playlists_count: playlistsCountRes.rows[0]?.count || 0,
      total_plays: Number(playsAndLikesRes.rows[0]?.total_plays || 0),
      total_likes: Number(playsAndLikesRes.rows[0]?.total_likes || 0),
      top_tracks: topTracksRes.rows.map((row) => ({
        id: row.id,
        title: row.title,
        cover_url: row.cover_url,
        audio_url: row.audio_url,
        duration: row.duration,
        track_number: row.track_number,
        is_premium_only: Boolean(row.is_premium_only),
        play_count: Number(row.play_count || 0),
        likes_count: Number(row.likes_count || 0),
        created_at: row.created_at,
      })),
      recent_followers: recentFollowersRes.rows,
      monthly_plays: monthlyPlaysRes.rows.map((row) => ({
        month: row.month,
        plays: Number(row.plays || 0),
      })),
    };
  }

  // ----------------------------------------------------
  // Tracks Management (Artist)
  // ----------------------------------------------------
  async getArtistTracks(userId) {
    const artist = await this.getOrCreateArtistForUser(userId);
    const result = await query(
      `SELECT t.id, t.album_id, t.artist_id, t.title, t.audio_url, t.cover_url,
              t.track_number, t.duration, t.is_premium_only, t.created_at, t.updated_at,
              COALESCE(ts.play_count, 0)::int AS play_count,
              COUNT(ult.user_id)::int AS likes_count
       FROM tracks t
       LEFT JOIN track_stats ts ON ts.track_id = t.id
       LEFT JOIN user_likes_tracks ult ON ult.track_id = t.id
       WHERE t.artist_id = $1
       GROUP BY t.id, ts.play_count
       ORDER BY t.created_at DESC, t.id ASC`,
      [artist.id],
    );

    return result.rows.map((row) => ({
      id: row.id,
      album_id: row.album_id,
      artist_id: row.artist_id,
      artist_name: artist.name,
      title: row.title,
      audio_url: row.audio_url,
      cover_url: row.cover_url,
      track_number: row.track_number,
      duration: row.duration,
      is_premium_only: Boolean(row.is_premium_only),
      play_count: Number(row.play_count || 0),
      likes_count: Number(row.likes_count || 0),
      created_at: row.created_at,
      updated_at: row.updated_at,
    }));
  }

  async uploadTrack(userId, data = {}) {
    const artist = await this.getOrCreateArtistForUser(userId);
    const title = String(data.title || '').trim();
    if (!title) {
      throw new BadRequestException('Track title is required');
    }

    const id = isUuid(data.id) ? data.id : crypto.randomUUID();
    const albumId = isUuid(data.album_id) ? data.album_id : null;
    const trackNumber =
      data.track_number !== undefined && data.track_number !== null && data.track_number !== ''
        ? Math.max(parseInt(data.track_number, 10) || 1, 1)
        : 1;
    const duration =
      data.duration !== undefined && data.duration !== null && data.duration !== ''
        ? Math.max(parseInt(data.duration, 10) || 0, 0)
        : 210;
    const isPremiumOnly =
      data.is_premium_only === true ||
      data.is_premium_only === 'true' ||
      data.isPremiumOnly === true ||
      data.isPremiumOnly === 'true';

    const audioUrl = data.audio_url || `/audio/${id}.mp3`;
    const coverUrl = data.cover_url || DEFAULT_TRACK_COVER;

    if (audioUrl && !isSafeMediaUrl(audioUrl)) {
      throw new BadRequestException('Invalid audio_url');
    }
    if (coverUrl && !isSafeMediaUrl(coverUrl)) {
      throw new BadRequestException('Invalid cover_url');
    }

    const result = await query(
      `INSERT INTO tracks
         (id, album_id, artist_id, title, audio_url, cover_url, track_number, duration, is_premium_only)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, album_id, artist_id, title, audio_url, cover_url,
                 track_number, duration, is_premium_only, created_at, updated_at`,
      [
        id,
        albumId,
        artist.id,
        title,
        audioUrl,
        coverUrl,
        trackNumber,
        duration,
        isPremiumOnly,
      ],
    );

    await query(
      `INSERT INTO track_stats (track_id, play_count)
       VALUES ($1, 0)
       ON CONFLICT (track_id) DO NOTHING`,
      [id],
    ).catch(() => {});

    return {
      ...result.rows[0],
      artist_name: artist.name,
      play_count: 0,
      likes_count: 0,
    };
  }

  async updateTrack(userId, role, trackId, data = {}) {
    if (!isUuid(trackId)) {
      throw new NotFoundException('Track not found');
    }

    const existing = await query(
      `SELECT t.id, a.user_id AS owner_user_id
       FROM tracks t
       LEFT JOIN artists a ON a.id = t.artist_id
       WHERE t.id = $1`,
      [trackId],
    );
    if (!existing.rows[0]) {
      throw new NotFoundException('Track not found');
    }
    if (role !== 'admin' && existing.rows[0].owner_user_id !== userId) {
      throw new ForbiddenException('You do not have permission to edit this track');
    }

    const isPremiumOnly =
      data.is_premium_only !== undefined
        ? Boolean(data.is_premium_only)
        : data.isPremiumOnly !== undefined
          ? Boolean(data.isPremiumOnly)
          : null;

    const result = await query(
      `UPDATE tracks
       SET title = COALESCE($2, title),
           track_number = COALESCE($3, track_number),
           duration = COALESCE($4, duration),
           is_premium_only = COALESCE($5::boolean, is_premium_only),
           updated_at = now()
       WHERE id = $1
       RETURNING id, album_id, artist_id, title, audio_url, cover_url,
                 track_number, duration, is_premium_only, created_at, updated_at`,
      [
        trackId,
        data.title !== undefined ? String(data.title).trim() || null : null,
        data.track_number !== undefined ? parseInt(data.track_number, 10) || 1 : null,
        data.duration !== undefined ? parseInt(data.duration, 10) || 0 : null,
        isPremiumOnly,
      ],
    );

    return result.rows[0];
  }

  async deleteTrack(userId, role, trackId) {
    if (!isUuid(trackId)) {
      throw new NotFoundException('Track not found');
    }

    const existing = await query(
      `SELECT t.id, t.cover_url, a.user_id AS owner_user_id
       FROM tracks t
       LEFT JOIN artists a ON a.id = t.artist_id
       WHERE t.id = $1`,
      [trackId],
    );
    if (!existing.rows[0]) {
      throw new NotFoundException('Track not found');
    }
    if (role !== 'admin' && existing.rows[0].owner_user_id !== userId) {
      throw new ForbiddenException('You do not have permission to delete this track');
    }

    await query('DELETE FROM tracks WHERE id = $1', [trackId]);
    return {
      message: 'Track deleted successfully',
      id: trackId,
      cover_url: existing.rows[0].cover_url || null,
    };
  }

  // ----------------------------------------------------
  // Playlists Management (Artist)
  // ----------------------------------------------------
  async getArtistPlaylists(userId) {
    if (!isUuid(userId)) {
      throw new UnauthorizedException('Authentication is required');
    }

    const playlistsRes = await query(
      `SELECT p.id, p.owner_id, u.username AS owner_name, p.name, p.is_public,
              p.created_at, p.updated_at,
              COUNT(pt.track_id)::int AS track_count
       FROM playlists p
       LEFT JOIN users u ON u.id = p.owner_id
       LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id
       WHERE p.owner_id = $1
       GROUP BY p.id, u.username
       ORDER BY p.created_at DESC, p.id ASC`,
      [userId],
    );

    return playlistsRes.rows;
  }

  async createArtistPlaylist(userId, data = {}) {
    if (!isUuid(userId)) {
      throw new UnauthorizedException('Authentication is required');
    }

    const name = String(data.name || '').trim();
    if (!name) {
      throw new BadRequestException('Playlist name is required');
    }

    const isPublic = data.is_public ?? data.isPublic ?? true;
    const inserted = await query(
      `INSERT INTO playlists (owner_id, name, is_public)
       VALUES ($1, $2, $3)
       RETURNING id, owner_id, name, is_public, created_at, updated_at`,
      [userId, name, Boolean(isPublic)],
    );

    const playlist = inserted.rows[0];
    const trackIds = Array.isArray(data.track_ids)
      ? data.track_ids
      : Array.isArray(data.trackIds)
        ? data.trackIds
        : [];

    let addedCount = 0;
    for (let i = 0; i < trackIds.length; i += 1) {
      const tid = trackIds[i];
      if (!isUuid(tid)) continue;
      const trackExists = await query('SELECT 1 FROM tracks WHERE id = $1', [tid]);
      if (!trackExists.rowCount) continue;
      await query(
        `INSERT INTO playlist_tracks (playlist_id, track_id, position)
         VALUES ($1, $2, $3)
         ON CONFLICT (playlist_id, track_id) DO NOTHING`,
        [playlist.id, tid, i + 1],
      );
      addedCount += 1;
    }

    return {
      ...playlist,
      track_count: addedCount,
    };
  }

  async deleteArtistPlaylist(userId, role, playlistId) {
    if (!isUuid(playlistId)) {
      throw new NotFoundException('Playlist not found');
    }

    const existing = await query(
      'SELECT id, owner_id FROM playlists WHERE id = $1',
      [playlistId],
    );
    if (!existing.rows[0]) {
      throw new NotFoundException('Playlist not found');
    }
    if (existing.rows[0].owner_id !== userId) {
      throw new ForbiddenException('Only the owner of this playlist can delete it');
    }

    await query('DELETE FROM playlists WHERE id = $1', [playlistId]);
    return { message: 'Playlist deleted successfully', id: playlistId };
  }

  // ----------------------------------------------------
  // Albums Management (Artist)
  // ----------------------------------------------------
  createAlbum(artistId, data) {
    return {
      id: crypto.randomUUID(),
      artist_id: artistId,
      title: data.title || 'Untitled Album',
      cover_url: data.cover_url || null,
      release_date: data.release_date || new Date().toISOString(),
      created_at: new Date().toISOString(),
    };
  }

  updateAlbum(id, data) {
    return {
      id,
      ...data,
      updated_at: new Date().toISOString(),
    };
  }

  deleteAlbum(id) {
    return { message: 'Album deleted successfully', id };
  }

  addTrackToAlbum(albumId, data) {
    return {
      message: 'Track added to album',
      album_id: albumId,
      track_id: data.track_id,
    };
  }

  removeTrackFromAlbum(albumId, trackId) {
    return {
      message: 'Track removed from album',
      album_id: albumId,
      track_id: trackId,
    };
  }

  // ----------------------------------------------------
  // Artist Directory & Follow
  // ----------------------------------------------------
  async createArtist(name, userId) {
    const artistId = crypto.randomUUID();
    const artistName = name || 'Artist';
    const ownerId = isUuid(userId) ? userId : null;
    const sourceAvatar = await resolveArtistAvatar(artistName);

    let avatarUrl = sourceAvatar;
    try {
      avatarUrl = await uploadArtistAvatar(artistId, sourceAvatar);
    } catch (err) {
      console.warn('[artist] Avatar upload fallback:', err.message);
    }

    const result = await query(
      `INSERT INTO artists (id, name, avatar_url, is_verified, user_id)
       VALUES ($1, $2, $3, FALSE, $4)
       RETURNING ${ARTIST_FIELDS}`,
      [artistId, artistName, avatarUrl, ownerId],
    );

    return toArtistDTO(result.rows[0]);
  }

  async findAll(page = 1, pageSize = 20) {
    const p = Math.max(parseInt(page, 10) || 1, 1);
    const ps = Math.min(Math.max(parseInt(pageSize, 10) || 20, 1), 100);

    const result = await query(
      `SELECT a.id, a.name,
              COALESCE(NULLIF(p.avatar_url, ''), a.avatar_url) AS avatar_url,
              a.bio, a.genre, a.is_verified,
              a.user_id, a.created_at, a.updated_at,
              COUNT(f.user_id)::int AS followers_count
       FROM artists a
       LEFT JOIN profiles p ON p.user_id = a.user_id
       LEFT JOIN user_follow_artists f ON f.artist_id = a.id
       GROUP BY a.id, p.avatar_url
       ORDER BY a.created_at ASC, a.id ASC
       LIMIT $1 OFFSET $2`,
      [ps, (p - 1) * ps],
    );

    return result.rows.map(toArtistDTO);
  }

  async findById(id) {
    if (!isUuid(id)) {
      throw new NotFoundException('Artist not found');
    }

    const result = await query(
      `SELECT a.id, a.name,
              COALESCE(NULLIF(p.avatar_url, ''), a.avatar_url) AS avatar_url,
              a.bio, a.genre, a.is_verified,
              a.user_id, a.created_at, a.updated_at,
              COUNT(f.user_id)::int AS followers_count
       FROM artists a
       LEFT JOIN profiles p ON p.user_id = a.user_id
       LEFT JOIN user_follow_artists f ON f.artist_id = a.id
       WHERE a.id = $1
       GROUP BY a.id, p.avatar_url`,
      [id],
    );

    if (!result.rows[0]) {
      throw new NotFoundException('Artist not found');
    }

    return toArtistDTO(result.rows[0]);
  }

  async getPublicArtistTracks(artistId) {
    if (!isUuid(artistId)) {
      return [];
    }

    const artistRes = await query(
      'SELECT id FROM artists WHERE id = $1 OR user_id = $1 LIMIT 1',
      [artistId],
    );
    const resolvedArtistId = artistRes.rows[0]?.id;
    if (!resolvedArtistId) {
      return [];
    }

    const res = await query(
      `SELECT t.id, t.album_id, t.artist_id, a.name AS artist_name,
              t.title, t.audio_url, t.cover_url, t.track_number,
              t.duration, t.is_premium_only, t.created_at, t.updated_at,
              COALESCE(ts.play_count, 0)::int AS play_count,
              COALESCE(ts.likes_count, 0)::int AS likes_count
       FROM tracks t
       INNER JOIN artists a ON a.id = t.artist_id
       LEFT JOIN track_stats ts ON ts.track_id = t.id
       WHERE t.artist_id = $1
       ORDER BY t.created_at DESC`,
      [resolvedArtistId],
    );

    return res.rows;
  }

  async getPublicArtistPlaylists(artistId, requesterId = null) {
    if (!isUuid(artistId)) {
      return [];
    }

    const artistRes = await query(
      'SELECT id, user_id, name FROM artists WHERE id = $1 OR user_id = $1 LIMIT 1',
      [artistId],
    );
    const artist = artistRes.rows[0];
    if (!artist || !artist.user_id) {
      return [];
    }

    const includePrivate = Boolean(requesterId && requesterId === artist.user_id);
    const playlistsRes = await query(
      `SELECT p.id, p.name, p.is_public, p.owner_id,
              COALESCE(pr.name, u.username, $2) AS owner_name,
              p.created_at, p.updated_at
       FROM playlists p
       LEFT JOIN users u ON u.id = p.owner_id
       LEFT JOIN profiles pr ON pr.user_id = p.owner_id
       WHERE p.owner_id = $1
         ${includePrivate ? '' : 'AND p.is_public = TRUE'}
       ORDER BY p.created_at DESC`,
      [artist.user_id, artist.name || 'Artist'],
    );

    if (playlistsRes.rows.length === 0) {
      return [];
    }

    const playlistIds = playlistsRes.rows.map((p) => p.id);
    const tracksRes = await query(
      `SELECT pt.playlist_id, pt.position,
              t.id, t.title, t.audio_url, t.cover_url, t.track_number,
              t.duration, t.is_premium_only, a.name AS artist_name
       FROM playlist_tracks pt
       INNER JOIN tracks t ON t.id = pt.track_id
       LEFT JOIN artists a ON a.id = t.artist_id
       WHERE pt.playlist_id = ANY($1::uuid[])
       ORDER BY pt.position ASC`,
      [playlistIds],
    );

    const tracksByPlaylist = new Map();
    for (const row of tracksRes.rows) {
      if (!tracksByPlaylist.has(row.playlist_id)) {
        tracksByPlaylist.set(row.playlist_id, []);
      }
      tracksByPlaylist.get(row.playlist_id).push({
        position: row.position,
        track: {
          id: row.id,
          title: row.title,
          artist_name: row.artist_name || artist.name || 'Artist',
          audio_url: row.audio_url,
          cover_url: row.cover_url,
          track_number: row.track_number,
          duration: row.duration,
          is_premium_only: row.is_premium_only,
        },
      });
    }

    return playlistsRes.rows.map((pl) => ({
      ...pl,
      tracks: tracksByPlaylist.get(pl.id) || [],
    }));
  }

  async follow(userId, artistId) {
    if (!isUuid(userId)) {
      throw new UnauthorizedException('Authentication is required');
    }
    if (!isUuid(artistId)) {
      throw new NotFoundException('Artist not found');
    }

    const artist = await query(
      'SELECT id, user_id FROM artists WHERE id = $1 OR user_id = $1 LIMIT 1',
      [artistId],
    );
    if (!artist.rowCount) {
      throw new NotFoundException('Artist not found');
    }

    const resolvedArtistId = artist.rows[0].id;

    if (artist.rows[0].user_id && artist.rows[0].user_id === userId) {
      throw new BadRequestException('You cannot follow your own artist profile');
    }

    try {
      await query(
        `INSERT INTO user_follow_artists (user_id, artist_id)
         VALUES ($1, $2)`,
        [userId, resolvedArtistId],
      );
    } catch (err) {
      if (err && err.code === '23505') {
        throw new ConflictException('Already following this artist');
      }
      throw err;
    }

    const [followersRes, followingRes] = await Promise.all([
      query(
        'SELECT count(*)::int AS count FROM user_follow_artists WHERE artist_id = $1',
        [resolvedArtistId],
      ),
      query(
        'SELECT count(*)::int AS count FROM user_follow_artists WHERE user_id = $1',
        [userId],
      ),
    ]);

    return {
      message: 'Successfully followed artist',
      artist_id: resolvedArtistId,
      followers_count: followersRes.rows[0]?.count || 0,
      following_count: followingRes.rows[0]?.count || 0,
    };
  }

  async unfollow(userId, artistId) {
    if (!isUuid(userId)) {
      throw new UnauthorizedException('Authentication is required');
    }
    if (!isUuid(artistId)) {
      throw new NotFoundException('Artist not found');
    }

    const artist = await query(
      'SELECT id FROM artists WHERE id = $1 OR user_id = $1 LIMIT 1',
      [artistId],
    );
    const resolvedArtistId = artist.rows[0]?.id || artistId;

    const result = await query(
      'DELETE FROM user_follow_artists WHERE user_id = $1 AND artist_id = $2',
      [userId, resolvedArtistId],
    );

    if (!result.rowCount) {
      throw new NotFoundException('Not following this artist');
    }

    const [followersRes, followingRes] = await Promise.all([
      query(
        'SELECT count(*)::int AS count FROM user_follow_artists WHERE artist_id = $1',
        [resolvedArtistId],
      ),
      query(
        'SELECT count(*)::int AS count FROM user_follow_artists WHERE user_id = $1',
        [userId],
      ),
    ]);

    return {
      message: 'Successfully unfollowed artist',
      artist_id: resolvedArtistId,
      followers_count: followersRes.rows[0]?.count || 0,
      following_count: followingRes.rows[0]?.count || 0,
    };
  }

  async checkFollowStatus(userId, artistId) {
    if (!isUuid(userId) || !isUuid(artistId)) {
      return { is_following: false };
    }

    const result = await query(
      `SELECT 1 FROM user_follow_artists f
       INNER JOIN artists a ON a.id = f.artist_id
       WHERE f.user_id = $1 AND (a.id = $2 OR a.user_id = $2)
       LIMIT 1`,
      [userId, artistId],
    );

    return { is_following: result.rowCount > 0 };
  }
}
