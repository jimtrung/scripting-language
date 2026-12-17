import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import crypto from 'crypto';
import { Op, isUuid } from '../database/orm';
import { Track, Artist, UserLikesTrack } from '../database/models';
import { parseOptionalTimestamp } from '../database/timestamp';

const DEFAULT_TRACK_COVER =
  'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4';

function toTrackDTO(row) {
  return {
    id: row.id,
    title: row.title,
    artist_name: row.artist?.name || row.artist_name || 'Unknown Artist',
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
    status: row.status || 'published',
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
    const now = createdAt ? new Date(createdAt) : new Date();

    try {
      const created = await Track.create({
        id,
        album_id: albumId,
        artist_id: data.artist_id,
        title: data.title || 'Untitled Track',
        audio_url: data.audio_url || `/audio/${id}.mp3`,
        cover_url: data.cover_url || DEFAULT_TRACK_COVER,
        track_number: trackNumber,
        duration,
        is_premium_only: isPremiumOnly,
        created_at: now,
        updated_at: now,
      });

      return toTrack(created.get({ plain: true }));
    } catch (err) {
      const pgCode = err?.original?.code || err?.parent?.code || err?.code;
      if (pgCode === '23503' || err?.name === 'SequelizeForeignKeyConstraintError') {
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
    const rows = await Track.findAll({
      where: { status: 'published' },
      include: [{ model: Artist, as: 'artist', attributes: ['name'] }],
      order: [
        ['created_at', 'DESC'],
        ['id', 'ASC'],
      ],
    });

    return rows.map((row) => toTrackDTO(row.get({ plain: true })));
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

    const row = await Track.findByPk(id);
    if (!row) {
      throw new NotFoundException(`Track with id "${id}" not found`);
    }

    return toTrack(row.get({ plain: true }));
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

    const row = await Track.findByPk(id);
    if (!row) {
      throw new NotFoundException(`Track with id "${id}" not found`);
    }

    const patch = { updated_at: new Date() };
    if (data.title !== undefined) patch.title = data.title;
    if (data.track_number !== undefined) {
      patch.track_number = parseInt(data.track_number, 10) || 0;
    }
    if (data.duration !== undefined) {
      patch.duration = parseInt(data.duration, 10) || 0;
    }

    const updated = await row.update(patch);
    return toTrack(updated.get({ plain: true }));
  }

  /**
   * Remove a track.
   * @param {string} id
   */
  async delete(id) {
    if (!isUuid(id)) {
      throw new NotFoundException(`Track with id "${id}" not found`);
    }

    const deletedCount = await Track.destroy({ where: { id } });
    if (!deletedCount) {
      throw new NotFoundException(`Track with id "${id}" not found`);
    }
  }

  async getFavorites(userId) {
    if (!isUuid(userId)) {
      return [];
    }

    const likes = await UserLikesTrack.findAll({
      where: { user_id: userId },
      include: [
        {
          model: Track,
          as: 'track',
          required: true,
          include: [{ model: Artist, as: 'artist', attributes: ['name'] }],
        },
      ],
      order: [
        ['created_at', 'DESC'],
        ['track_id', 'ASC'],
      ],
    });

    return likes.map((like) => toTrackDTO(like.track.get({ plain: true })));
  }

  async addFavorite(userId, trackId, createdAt = null) {
    if (!isUuid(userId)) {
      throw new BadRequestException('A valid user is required');
    }
    if (!isUuid(trackId)) {
      throw new NotFoundException(`Track with id "${trackId}" not found`);
    }

    const resolvedCreatedAt = parseOptionalTimestamp(createdAt);

    await UserLikesTrack.findOrCreate({
      where: { user_id: userId, track_id: trackId },
      defaults: {
        user_id: userId,
        track_id: trackId,
        created_at: resolvedCreatedAt ? new Date(resolvedCreatedAt) : new Date(),
      },
    });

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

    await UserLikesTrack.destroy({
      where: { user_id: userId, track_id: trackId },
    });

    return {
      success: true,
      message: 'Track removed from favorites',
      track_id: trackId,
    };
  }

  async search(queryText) {
    if (!queryText) return [];
    const pattern = `%${queryText}%`;

    const rows = await Track.findAll({
      include: [{ model: Artist, as: 'artist', attributes: ['name'], required: false }],
      where: {
        [Op.or]: [
          { title: { [Op.iLike]: pattern } },
          { '$artist.name$': { [Op.iLike]: pattern } },
        ],
      },
      order: [
        ['created_at', 'DESC'],
        ['id', 'ASC'],
      ],
    });

    return rows.map((row) => toTrackDTO(row.get({ plain: true })));
  }
}
