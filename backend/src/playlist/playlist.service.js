import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { Op, isUuid } from '../database/orm';
import { Playlist, PlaylistTrack, Track, Artist, User } from '../database/models';
import { parseOptionalTimestamp } from '../database/timestamp';

function toPosition(value) {
  const parsed = parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

@Injectable()
export class PlaylistService {
  async findAll(requesterId = null) {
    const where = isUuid(requesterId)
      ? { [Op.or]: [{ is_public: true }, { owner_id: requesterId }] }
      : { is_public: true };

    const rows = await Playlist.findAll({
      where,
      include: [{ model: User, as: 'owner', attributes: ['username'] }],
      order: [
        ['created_at', 'DESC'],
        ['id', 'ASC'],
      ],
    });

    const plainRows = rows.map((r) => (typeof r.get === 'function' ? r.get({ plain: true }) : r));
    const trackMap = await this._loadTracks(plainRows.map((row) => row.id));

    return plainRows.map((row) =>
      this._toPlaylistDTO(row, trackMap.get(row.id) || []),
    );
  }

  async findById(id, requesterId = null, options = {}) {
    if (!isUuid(id)) {
      throw new NotFoundException(`Playlist with id "${id}" not found`);
    }

    const found = await Playlist.findByPk(id, {
      include: [{ model: User, as: 'owner', attributes: ['username'] }],
    });

    if (!found) {
      throw new NotFoundException(`Playlist with id "${id}" not found`);
    }

    const row = typeof found.get === 'function' ? found.get({ plain: true }) : found;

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
    const now = createdAt ? new Date(createdAt) : new Date();

    const created = await Playlist.create({
      owner_id: ownerId,
      name,
      is_public: Boolean(isPublic),
      created_at: now,
      updated_at: now,
    });

    return this.findById(created.id, ownerId);
  }

  async update(id, data = {}) {
    if (!isUuid(id)) {
      throw new NotFoundException(`Playlist with id "${id}" not found`);
    }

    const playlist = await Playlist.findByPk(id);
    if (!playlist) {
      throw new NotFoundException(`Playlist with id "${id}" not found`);
    }

    const patch = { updated_at: new Date() };
    if (data.name !== undefined && data.name !== null) {
      patch.name = data.name;
    }
    const isPublic = data.is_public ?? data.isPublic;
    if (isPublic !== undefined && isPublic !== null) {
      patch.is_public = Boolean(isPublic);
    }

    await playlist.update(patch);

    return this.findById(id, null, { skipPrivacyCheck: true });
  }

  async delete(id) {
    if (!isUuid(id)) {
      throw new NotFoundException(`Playlist with id "${id}" not found`);
    }

    const deletedCount = await Playlist.destroy({ where: { id } });
    if (!deletedCount) {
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

    const playlist = await Playlist.findByPk(playlistId, { attributes: ['id'] });
    if (!playlist) {
      throw new NotFoundException(`Playlist with id "${playlistId}" not found`);
    }

    const track = await Track.findByPk(trackId, { attributes: ['id', 'status'] });
    if (!track) {
      throw new NotFoundException(`Track with id "${trackId}" not found`);
    }
    if (track.status && track.status !== 'published') {
      throw new BadRequestException('This track is currently unavailable and cannot be added to playlists');
    }

    let resolvedPosition = toPosition(position);
    if (resolvedPosition === null) {
      const maxPos = await PlaylistTrack.max('position', {
        where: { playlist_id: playlistId },
      });
      resolvedPosition = (Number(maxPos) || 0) + 1;
    }

    const resolvedAddedAt = parseOptionalTimestamp(addedAt);
    const existing = await PlaylistTrack.findOne({
      where: { playlist_id: playlistId, track_id: trackId },
    });

    if (existing) {
      await existing.update({ position: resolvedPosition });
    } else {
      await PlaylistTrack.create({
        playlist_id: playlistId,
        track_id: trackId,
        position: resolvedPosition,
        added_at: resolvedAddedAt ? new Date(resolvedAddedAt) : new Date(),
      });
    }

    return this.findById(playlistId, null, { skipPrivacyCheck: true });
  }

  async removeTrack(playlistId, trackId) {
    if (!isUuid(playlistId)) {
      throw new NotFoundException(`Playlist with id "${playlistId}" not found`);
    }

    const playlist = await Playlist.findByPk(playlistId, { attributes: ['id'] });
    if (!playlist) {
      throw new NotFoundException(`Playlist with id "${playlistId}" not found`);
    }

    await PlaylistTrack.destroy({
      where: { playlist_id: playlistId, track_id: trackId },
    });

    return this.findById(playlistId, null, { skipPrivacyCheck: true });
  }

  async _loadTracks(playlistIds) {
    const trackMap = new Map();
    if (!playlistIds.length) {
      return trackMap;
    }

    const rows = await PlaylistTrack.findAll({
      where: { playlist_id: { [Op.in]: playlistIds } },
      include: [
        {
          model: Track,
          as: 'track',
          required: false,
          include: [{ model: Artist, as: 'artist', attributes: ['name'] }],
        },
      ],
      order: [
        ['playlist_id', 'ASC'],
        ['position', 'ASC'],
      ],
    });

    for (const item of rows) {
      const pt = typeof item.get === 'function' ? item.get({ plain: true }) : item;
      if (!trackMap.has(pt.playlist_id)) {
        trackMap.set(pt.playlist_id, []);
      }
      trackMap.get(pt.playlist_id).push(pt);
    }

    return trackMap;
  }

  _toPlaylistDTO(row, trackRows) {
    const tracks = trackRows.map((pt) => {
      const t = pt.track || pt;
      return {
        id: pt.track_id,
        position: pt.position,
        track: {
          id: pt.track_id,
          title: t.title,
          artist_name: t.artist?.name || pt.artist_name || 'Unknown Artist',
          audio_url: t.audio_url,
          cover_url: t.cover_url,
          track_number: t.track_number,
          duration: t.duration,
          is_premium_only: Boolean(t.is_premium_only),
        },
        added_at: pt.added_at,
      };
    });

    return {
      id: row.id,
      owner_id: row.owner_id,
      owner_name: row.owner?.username || row.owner_name || 'Unknown User',
      name: row.name,
      is_public: row.is_public,
      tracks,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }
}
