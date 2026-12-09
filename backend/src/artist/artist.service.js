import {
  Injectable,
  NotFoundException,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import crypto from 'crypto';
import { query, isUuid } from '../database/pool';
import {
  resolveArtistAvatar,
  resolveStoredAvatar,
  uploadArtistAvatar,
} from './artist-image';

const ARTIST_FIELDS = `
  id, name, avatar_url, is_verified, user_id, created_at, updated_at
`;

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
    is_verified: row.is_verified,
    user_id: row.user_id || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

@Injectable()
export class ArtistService {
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
      `SELECT ${ARTIST_FIELDS}
       FROM artists
       ORDER BY created_at ASC, id ASC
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
      `SELECT ${ARTIST_FIELDS} FROM artists WHERE id = $1`,
      [id],
    );

    if (!result.rows[0]) {
      throw new NotFoundException('Artist not found');
    }

    return toArtistDTO(result.rows[0]);
  }

  getArtistTracks(artistId) {
    return [
      {
        id: crypto.randomUUID(),
        artist_id: artistId,
        title: 'Artist Sample Track 1',
        audio_url: 'https://example.com/audio1.mp3',
        cover_url: 'https://example.com/cover1.jpg',
        track_number: 1,
        status: 'published',
      },
    ];
  }

  uploadTrack(artistId, data) {
    return {
      id: crypto.randomUUID(),
      artist_id: artistId || 'artist-1',
      title: data.title || 'Untitled Track',
      audio_url: data.audio_url || 'https://example.com/sample.mp3',
      cover_url: data.cover_url || null,
      track_number: data.track_number || 1,
      status: 'published',
      created_at: new Date().toISOString(),
    };
  }

  updateTrack(id, data) {
    return {
      id,
      ...data,
      updated_at: new Date().toISOString(),
    };
  }

  deleteTrack(id) {
    return { message: 'Track deleted successfully', id };
  }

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

  async follow(userId, artistId) {
    if (!isUuid(userId)) {
      throw new UnauthorizedException('Authentication is required');
    }
    if (!isUuid(artistId)) {
      throw new NotFoundException('Artist not found');
    }

    const artist = await query('SELECT 1 FROM artists WHERE id = $1', [
      artistId,
    ]);
    if (!artist.rowCount) {
      throw new NotFoundException('Artist not found');
    }

    try {
      await query(
        `INSERT INTO user_follow_artists (user_id, artist_id)
         VALUES ($1, $2)`,
        [userId, artistId],
      );
    } catch (err) {
      if (err && err.code === '23505') {
        throw new ConflictException('Already following this artist');
      }
      throw err;
    }

    return { message: 'Successfully followed artist', artist_id: artistId };
  }

  async unfollow(userId, artistId) {
    if (!isUuid(userId)) {
      throw new UnauthorizedException('Authentication is required');
    }
    if (!isUuid(artistId)) {
      throw new NotFoundException('Artist not found');
    }

    const result = await query(
      'DELETE FROM user_follow_artists WHERE user_id = $1 AND artist_id = $2',
      [userId, artistId],
    );

    if (!result.rowCount) {
      throw new NotFoundException('Not following this artist');
    }

    return { message: 'Successfully unfollowed artist', artist_id: artistId };
  }

  async checkFollowStatus(userId, artistId) {
    if (!isUuid(userId) || !isUuid(artistId)) {
      return { is_following: false };
    }

    const result = await query(
      `SELECT 1 FROM user_follow_artists
       WHERE user_id = $1 AND artist_id = $2`,
      [userId, artistId],
    );

    return { is_following: result.rowCount > 0 };
  }
}
