import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';

@Injectable()
export class PlaylistService {
  constructor() {
    /** @type {Map<string, object>} */
    this.playlists = new Map();

    /** @type {Map<string, object[]>} playlist_id -> PlaylistTrack[] */
    this.playlistTracks = new Map();

    this._seed();
  }

  // ── seed data ───────────────────────────────────────────────────────

  _seed() {
    const now = new Date().toISOString();

    // Sample tracks (stand-in TrackDTOs)
    const tracks = [
      {
        id: randomUUID(),
        title: 'Midnight City',
        artist_name: 'M83',
        audio_url: '/audio/midnight-city.mp3',
        cover_url: '/covers/midnight-city.jpg',
        track_number: 1,
        duration: 243,
      },
      {
        id: randomUUID(),
        title: 'Blinding Lights',
        artist_name: 'The Weeknd',
        audio_url: '/audio/blinding-lights.mp3',
        cover_url: '/covers/blinding-lights.jpg',
        track_number: 2,
        duration: 200,
      },
      {
        id: randomUUID(),
        title: 'Starboy',
        artist_name: 'The Weeknd',
        audio_url: '/audio/starboy.mp3',
        cover_url: '/covers/starboy.jpg',
        track_number: 3,
        duration: 230,
      },
      {
        id: randomUUID(),
        title: 'Levitating',
        artist_name: 'Dua Lipa',
        audio_url: '/audio/levitating.mp3',
        cover_url: '/covers/levitating.jpg',
        track_number: 1,
        duration: 203,
      },
    ];

    // ── Playlist 1 ────────────────────────────────────────────────────
    const p1Id = randomUUID();
    this.playlists.set(p1Id, {
      id: p1Id,
      owner_id: 'user-1',
      owner_name: 'Alice',
      name: 'Synthwave Vibes',
      is_public: true,
      created_at: now,
      updated_at: now,
    });

    this.playlistTracks.set(p1Id, [
      {
        playlist_id: p1Id,
        track_id: tracks[0].id,
        position: 1,
        added_at: now,
        _track: tracks[0],
      },
      {
        playlist_id: p1Id,
        track_id: tracks[1].id,
        position: 2,
        added_at: now,
        _track: tracks[1],
      },
      {
        playlist_id: p1Id,
        track_id: tracks[2].id,
        position: 3,
        added_at: now,
        _track: tracks[2],
      },
    ]);

    // ── Playlist 2 ────────────────────────────────────────────────────
    const p2Id = randomUUID();
    this.playlists.set(p2Id, {
      id: p2Id,
      owner_id: 'user-2',
      owner_name: 'Bob',
      name: 'Pop Hits',
      is_public: true,
      created_at: now,
      updated_at: now,
    });

    this.playlistTracks.set(p2Id, [
      {
        playlist_id: p2Id,
        track_id: tracks[3].id,
        position: 1,
        added_at: now,
        _track: tracks[3],
      },
      {
        playlist_id: p2Id,
        track_id: tracks[1].id,
        position: 2,
        added_at: now,
        _track: tracks[1],
      },
    ]);
  }

  // ── helpers ─────────────────────────────────────────────────────────

  _toPlaylistDTO(playlist) {
    const rawTracks = this.playlistTracks.get(playlist.id) || [];

    const tracks = rawTracks.map((pt) => ({
      id: pt.track_id,
      position: pt.position,
      track: { ...pt._track },
      added_at: pt.added_at,
    }));

    return {
      id: playlist.id,
      owner_id: playlist.owner_id,
      owner_name: playlist.owner_name,
      name: playlist.name,
      is_public: playlist.is_public,
      tracks,
      created_at: playlist.created_at,
      updated_at: playlist.updated_at,
    };
  }

  // ── public API ──────────────────────────────────────────────────────

  async findAll() {
    const playlists = Array.from(this.playlists.values());
    return playlists.map((p) => this._toPlaylistDTO(p));
  }

  async findById(id) {
    const playlist = this.playlists.get(id);
    if (!playlist) {
      throw new NotFoundException(`Playlist with id "${id}" not found`);
    }
    return this._toPlaylistDTO(playlist);
  }

  async create(ownerId, data) {
    const id = randomUUID();
    const now = new Date().toISOString();

    const isUuid = (str) =>
      typeof str === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str);
    const validOwnerId = isUuid(ownerId) ? ownerId : randomUUID();

    const newPlaylist = {
      id,
      owner_id: validOwnerId,
      owner_name: data.owner_name || 'My Library',
      name: data.name || 'New Playlist',
      is_public: data.is_public ?? true,
      created_at: now,
      updated_at: now,
    };
    this.playlists.set(id, newPlaylist);
    this.playlistTracks.set(id, []);
    return this._toPlaylistDTO(newPlaylist);
  }

  async update(id, data) {
    const playlist = this.playlists.get(id);
    if (!playlist) {
      throw new NotFoundException(`Playlist with id "${id}" not found`);
    }
    if (data.name !== undefined) playlist.name = data.name;
    if (data.is_public !== undefined) playlist.is_public = data.is_public;
    playlist.updated_at = new Date().toISOString();
    this.playlists.set(id, playlist);
    return this._toPlaylistDTO(playlist);
  }

  async delete(id) {
    if (!this.playlists.has(id)) {
      throw new NotFoundException(`Playlist with id "${id}" not found`);
    }
    this.playlists.delete(id);
    this.playlistTracks.delete(id);
    return { success: true, message: 'Playlist deleted' };
  }

  async addTrack(playlistId, trackId, position) {
    const playlist = this.playlists.get(playlistId);
    if (!playlist) {
      throw new NotFoundException(`Playlist with id "${playlistId}" not found`);
    }
    const currentTracks = this.playlistTracks.get(playlistId) || [];
    const pos =
      position !== undefined && position !== null
        ? parseInt(position, 10)
        : currentTracks.length + 1;
    const now = new Date().toISOString();
    currentTracks.push({
      playlist_id: playlistId,
      track_id: trackId,
      position: pos,
      added_at: now,
      _track: {
        id: trackId,
        title: 'Track ' + trackId.slice(0, 4),
        artist_name: 'Artist',
        audio_url: '/audio/sample.mp3',
        cover_url: '/covers/sample.jpg',
        track_number: pos,
        duration: 180,
      },
    });
    this.playlistTracks.set(playlistId, currentTracks);
    return this._toPlaylistDTO(playlist);
  }

  async removeTrack(playlistId, trackId) {
    const playlist = this.playlists.get(playlistId);
    if (!playlist) {
      throw new NotFoundException(`Playlist with id "${playlistId}" not found`);
    }
    let currentTracks = this.playlistTracks.get(playlistId) || [];
    currentTracks = currentTracks.filter((t) => t.track_id !== trackId);
    this.playlistTracks.set(playlistId, currentTracks);
    return this._toPlaylistDTO(playlist);
  }
}
