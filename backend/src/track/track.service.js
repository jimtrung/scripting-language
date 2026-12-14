import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import crypto from 'crypto';
import { query, isUuid } from '../database/pool';
import { parseOptionalTimestamp } from '../database/timestamp';

const DEFAULT_TRACK_COVER =
  'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4';

const TRACK_FIELDS = `
  id, album_id, artist_id, title, audio_url, cover_url,
  track_number, duration, is_premium_only, created_at, updated_at
`;

function toTrackDTO(row) {
  return {
    id: row.id,
    title: row.title,
    artist_name: row.artist_name || 'Unknown Artist',
    audio_url: row.audio_url,
    cover_url: row.cover_url,
    track_number: row.track_number,
    duration: row.duration,
    is_premium_only: Boolean(row.is_premium_only),
  };
}

function toTrack(row) {
  return {
    id: row.id,
    artist_id: row.artist_id,
    album_id: row.album_id,
    title: row.title,
    audio_url: row.audio_url,
    cover_url: row.cover_url,
    track_number: row.track_number,
    duration: row.duration,
    is_premium_only: Boolean(row.is_premium_only),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

@Injectable()
export class TrackService {
  /**
   * Create a new track.
   * @param {object} data - { id?, artist_id, album_id?, title, audio_url, cover_url?, track_number, duration? }
   * @returns {object} The created track
   */
  async create(data = {}) {
    const id = isUuid(data.id) ? data.id : crypto.randomUUID();

    if (!isUuid(data.artist_id)) {
      throw new BadRequestException(
        'artist_id must reference an existing artist',
      );
    }

    const albumId = isUuid(data.album_id) ? data.album_id : null;
    const trackNumber =
      data.track_number !== undefined && data.track_number !== null
        ? parseInt(data.track_number, 10) || 1
        : 1;
    const duration =
      data.duration !== undefined && data.duration !== null
        ? parseInt(data.duration, 10) || 0
        : 210;
    const isPremiumOnly =
      data.is_premium_only === true ||
      data.is_premium_only === 'true' ||
      data.isPremiumOnly === true ||
      data.isPremiumOnly === 'true';
    const createdAt = parseOptionalTimestamp(data.created_at || data.createdAt);

    try {
      const result = await query(
        `INSERT INTO tracks
           (id, album_id, artist_id, title, audio_url, cover_url, track_number, duration, is_premium_only, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, COALESCE($10::timestamptz, now()), COALESCE($10::timestamptz, now()))
         RETURNING ${TRACK_FIELDS}`,
        [
          id,
          albumId,
          data.artist_id,
          data.title || 'Untitled Track',
          data.audio_url || `/audio/${id}.mp3`,
          data.cover_url || DEFAULT_TRACK_COVER,
          trackNumber,
          duration,
          isPremiumOnly,
          createdAt,
        ],
      );

      return toTrack(result.rows[0]);
    } catch (err) {
      if (err && err.code === '23503') {
        throw new BadRequestException(
          'artist_id or album_id does not reference an existing record',
        );
      }
      throw err;
    }
  }

  /**
   * Return all tracks as TrackDTO[] with artist_name joined.
   * @returns {object[]}
   */
  async findAll() {
    const result = await query(
      `SELECT t.id, t.title, a.name AS artist_name,
              t.audio_url, t.cover_url, t.track_number, t.duration,
              t.is_premium_only
       FROM tracks t
       LEFT JOIN artists a ON a.id = t.artist_id
       ORDER BY t.created_at DESC, t.id ASC`,
    );

    return result.rows.map(toTrackDTO);
  }

  /**
   * Return a single track with full details.
   * @param {string} id
   * @returns {object}
   */
  async findById(id) {
    if (!isUuid(id)) {
      throw new NotFoundException(`Track with id "${id}" not found`);
    }

    const result = await query(
      `SELECT ${TRACK_FIELDS} FROM tracks WHERE id = $1`,
      [id],
    );

    if (!result.rows[0]) {
      throw new NotFoundException(`Track with id "${id}" not found`);
    }

    return toTrack(result.rows[0]);
  }

  /**
   * Update track metadata.
   * @param {string} id
   * @param {object} data - { title?, track_number?, duration? }
   * @returns {object} The updated track
   */
  async update(id, data = {}) {
    if (!isUuid(id)) {
      throw new NotFoundException(`Track with id "${id}" not found`);
    }

    const result = await query(
      `UPDATE tracks
       SET title = COALESCE($2, title),
           track_number = COALESCE($3, track_number),
           duration = COALESCE($4, duration),
           updated_at = now()
       WHERE id = $1
       RETURNING ${TRACK_FIELDS}`,
      [
        id,
        data.title !== undefined ? data.title : null,
        data.track_number !== undefined
          ? parseInt(data.track_number, 10) || 0
          : null,
        data.duration !== undefined ? parseInt(data.duration, 10) || 0 : null,
      ],
    );

    if (!result.rows[0]) {
      throw new NotFoundException(`Track with id "${id}" not found`);
    }

    return toTrack(result.rows[0]);
  }

  /**
   * Remove a track.
   * @param {string} id
   */
  async delete(id) {
    if (!isUuid(id)) {
      throw new NotFoundException(`Track with id "${id}" not found`);
    }

    const result = await query('DELETE FROM tracks WHERE id = $1', [id]);

    if (!result.rowCount) {
      throw new NotFoundException(`Track with id "${id}" not found`);
    }
  }

  async getFavorites(userId) {
    if (!isUuid(userId)) {
      return [];
    }

    const result = await query(
      `SELECT t.id, t.title, a.name AS artist_name,
              t.audio_url, t.cover_url, t.track_number, t.duration,
              t.is_premium_only
       FROM user_likes_tracks ult
       INNER JOIN tracks t ON t.id = ult.track_id
       LEFT JOIN artists a ON a.id = t.artist_id
       WHERE ult.user_id = $1
       ORDER BY ult.created_at DESC, t.id ASC`,
      [userId],
    );

    return result.rows.map(toTrackDTO);
  }

  async addFavorite(userId, trackId, createdAt = null) {
    if (!isUuid(userId)) {
      throw new BadRequestException('A valid user is required');
    }
    if (!isUuid(trackId)) {
      throw new NotFoundException(`Track with id "${trackId}" not found`);
    }

    const resolvedCreatedAt = parseOptionalTimestamp(createdAt);

    await query(
      `INSERT INTO user_likes_tracks (user_id, track_id, created_at)
       VALUES ($1, $2, COALESCE($3::timestamptz, now()))
       ON CONFLICT DO NOTHING`,
      [userId, trackId, resolvedCreatedAt],
    );

    return {
      success: true,
      message: 'Track added to favorites',
      track_id: trackId,
    };
  }

  async removeFavorite(userId, trackId) {
    if (!isUuid(userId)) {
      throw new BadRequestException('A valid user is required');
    }
    if (!isUuid(trackId)) {
      throw new NotFoundException(`Track with id "${trackId}" not found`);
    }

    await query(
      'DELETE FROM user_likes_tracks WHERE user_id = $1 AND track_id = $2',
      [userId, trackId],
    );

    return {
      success: true,
      message: 'Track removed from favorites',
      track_id: trackId,
    };
  }

  async search(queryText) {
    if (!queryText) return [];

    const result = await query(
      `SELECT t.id, t.title, a.name AS artist_name,
              t.audio_url, t.cover_url, t.track_number, t.duration,
              t.is_premium_only
       FROM tracks t
       LEFT JOIN artists a ON a.id = t.artist_id
       WHERE t.title ILIKE $1 OR a.name ILIKE $1
       ORDER BY t.created_at DESC, t.id ASC`,
      [`%${queryText}%`],
    );

    return result.rows.map(toTrackDTO);
  }
}
