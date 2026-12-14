import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { query, isUuid } from '../database/pool';
import { parseOptionalTimestamp } from '../database/timestamp';

const PLAYLIST_FIELDS = `
  p.id, p.owner_id, u.username AS owner_name, p.name, p.is_public,
  p.created_at, p.updated_at
`;

function toPosition(value) {
  const parsed = parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

@Injectable()
export class PlaylistService {
  async findAll(requesterId = null) {
    const result = isUuid(requesterId)
      ? await query(
          `SELECT ${PLAYLIST_FIELDS}
           FROM playlists p
           LEFT JOIN users u ON u.id = p.owner_id
           WHERE p.is_public = TRUE OR p.owner_id = $1
           ORDER BY p.created_at DESC, p.id ASC`,
          [requesterId],
        )
      : await query(
          `SELECT ${PLAYLIST_FIELDS}
           FROM playlists p
           LEFT JOIN users u ON u.id = p.owner_id
           WHERE p.is_public = TRUE
           ORDER BY p.created_at DESC, p.id ASC`,
        );

    const trackMap = await this._loadTracks(result.rows.map((row) => row.id));

    return result.rows.map((row) =>
      this._toPlaylistDTO(row, trackMap.get(row.id) || []),
    );
  }

  async findById(id, requesterId = null, options = {}) {
    if (!isUuid(id)) {
      throw new NotFoundException(`Playlist with id "${id}" not found`);
    }

    const result = await query(
      `SELECT ${PLAYLIST_FIELDS}
       FROM playlists p
       LEFT JOIN users u ON u.id = p.owner_id
       WHERE p.id = $1`,
      [id],
    );

    const row = result.rows[0];
    if (!row) {
      throw new NotFoundException(`Playlist with id "${id}" not found`);
    }

    if (!options.skipPrivacyCheck && !row.is_public && row.owner_id !== requesterId) {
      throw new NotFoundException(`Playlist with id "${id}" not found`);
    }

    const trackMap = await this._loadTracks([id]);

    return this._toPlaylistDTO(row, trackMap.get(id) || []);
  }

  async create(ownerId, data = {}) {
    if (!isUuid(ownerId)) {
      throw new BadRequestException(
        'A valid authenticated user is required to create a playlist',
      );
    }

    const name = data.name || 'New Playlist';
    const isPublic = data.is_public ?? data.isPublic ?? true;
    const createdAt = parseOptionalTimestamp(data.created_at || data.createdAt);

    const result = await query(
      `INSERT INTO playlists (owner_id, name, is_public, created_at, updated_at)
       VALUES ($1, $2, $3, COALESCE($4::timestamptz, now()), COALESCE($4::timestamptz, now()))
       RETURNING id`,
      [ownerId, name, Boolean(isPublic), createdAt],
    );

    return this.findById(result.rows[0].id, ownerId);
  }

  async update(id, data = {}) {
    if (!isUuid(id)) {
      throw new NotFoundException(`Playlist with id "${id}" not found`);
    }

    const isPublic = data.is_public ?? data.isPublic ?? null;

    const result = await query(
      `UPDATE playlists
       SET name = COALESCE($2, name),
           is_public = COALESCE($3::boolean, is_public),
           updated_at = now()
       WHERE id = $1
       RETURNING id`,
      [id, data.name ?? null, isPublic],
    );

    if (!result.rows[0]) {
      throw new NotFoundException(`Playlist with id "${id}" not found`);
    }

    return this.findById(id, null, { skipPrivacyCheck: true });
  }

  async delete(id) {
    if (!isUuid(id)) {
      throw new NotFoundException(`Playlist with id "${id}" not found`);
    }

    const result = await query('DELETE FROM playlists WHERE id = $1', [id]);

    if (!result.rowCount) {
      throw new NotFoundException(`Playlist with id "${id}" not found`);
    }

    return { success: true, message: 'Playlist deleted' };
  }

  async addTrack(playlistId, trackId, position, addedAt = null) {
    if (!isUuid(playlistId)) {
      throw new NotFoundException(`Playlist with id "${playlistId}" not found`);
    }
    if (!isUuid(trackId)) {
      throw new BadRequestException('track_id must be a valid track id');
    }

    const playlist = await query('SELECT 1 FROM playlists WHERE id = $1', [
      playlistId,
    ]);
    if (!playlist.rowCount) {
      throw new NotFoundException(`Playlist with id "${playlistId}" not found`);
    }

    const track = await query('SELECT 1 FROM tracks WHERE id = $1', [trackId]);
    if (!track.rowCount) {
      throw new NotFoundException(`Track with id "${trackId}" not found`);
    }

    let resolvedPosition = toPosition(position);
    if (resolvedPosition === null) {
      const next = await query(
        `SELECT COALESCE(MAX(position), 0) + 1 AS position
         FROM playlist_tracks
         WHERE playlist_id = $1`,
        [playlistId],
      );
      resolvedPosition = next.rows[0].position;
    }

    const resolvedAddedAt = parseOptionalTimestamp(addedAt);

    await query(
      `INSERT INTO playlist_tracks (playlist_id, track_id, position, added_at)
       VALUES ($1, $2, $3, COALESCE($4::timestamptz, now()))
       ON CONFLICT (playlist_id, track_id)
       DO UPDATE SET position = EXCLUDED.position`,
      [playlistId, trackId, resolvedPosition, resolvedAddedAt],
    );

    return this.findById(playlistId, null, { skipPrivacyCheck: true });
  }

  async removeTrack(playlistId, trackId) {
    if (!isUuid(playlistId)) {
      throw new NotFoundException(`Playlist with id "${playlistId}" not found`);
    }

    const playlist = await query('SELECT 1 FROM playlists WHERE id = $1', [
      playlistId,
    ]);
    if (!playlist.rowCount) {
      throw new NotFoundException(`Playlist with id "${playlistId}" not found`);
    }

    await query(
      'DELETE FROM playlist_tracks WHERE playlist_id = $1 AND track_id = $2',
      [playlistId, trackId],
    );

    return this.findById(playlistId, null, { skipPrivacyCheck: true });
  }

  async _loadTracks(playlistIds) {
    const trackMap = new Map();
    if (!playlistIds.length) {
      return trackMap;
    }

    const result = await query(
      `SELECT pt.playlist_id, pt.track_id, pt.position, pt.added_at,
              t.title, t.audio_url, t.cover_url, t.track_number, t.duration,
              t.is_premium_only,
              a.name AS artist_name
       FROM playlist_tracks pt
       LEFT JOIN tracks t ON t.id = pt.track_id
       LEFT JOIN artists a ON a.id = t.artist_id
       WHERE pt.playlist_id = ANY($1::uuid[])
       ORDER BY pt.playlist_id ASC, pt.position ASC`,
      [playlistIds],
    );

    for (const row of result.rows) {
      if (!trackMap.has(row.playlist_id)) {
        trackMap.set(row.playlist_id, []);
      }
      trackMap.get(row.playlist_id).push(row);
    }

    return trackMap;
  }

  _toPlaylistDTO(row, trackRows) {
    const tracks = trackRows.map((pt) => ({
      id: pt.track_id,
      position: pt.position,
      track: {
        id: pt.track_id,
        title: pt.title,
        artist_name: pt.artist_name || 'Unknown Artist',
        audio_url: pt.audio_url,
        cover_url: pt.cover_url,
        track_number: pt.track_number,
        duration: pt.duration,
        is_premium_only: Boolean(pt.is_premium_only),
      },
      added_at: pt.added_at,
    }));

    return {
      id: row.id,
      owner_id: row.owner_id,
      owner_name: row.owner_name || 'Unknown User',
      name: row.name,
      is_public: row.is_public,
      tracks,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }
}
