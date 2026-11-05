import { Injectable, NotFoundException } from '@nestjs/common';
import crypto from 'crypto';

@Injectable()
export class TrackService {
  constructor() {
    /** @type {Map<string, object>} */
    this.tracks = new Map();

    // Favorites: Set of `${userId}:${trackId}`
    this.favorites = new Set();

    // Placeholder artist lookup
    this.artists = new Map([
      ['artist-1', 'The Weeknd'],
      ['artist-2', 'Taylor Swift'],
      ['artist-3', 'Billie Eilish'],
      ['artist-4', 'Kendrick Lamar'],
      ['artist-5', 'Dua Lipa'],
    ]);

    this._seed();
  }

  _seed() {
    const seedData = [
      {
        id: crypto.randomUUID(),
        artist_id: 'artist-1',
        title: 'Blinding Lights',
        audio_url: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3',
        cover_url: 'https://images.unsplash.com/photo-1614613535308-eb5fbd3d2c17',
        track_number: 1,
        duration: 200,
      },
      {
        id: crypto.randomUUID(),
        artist_id: 'artist-1',
        title: 'Starboy',
        audio_url: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-2.mp3',
        cover_url: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4',
        track_number: 2,
        duration: 230,
      },
      {
        id: crypto.randomUUID(),
        artist_id: 'artist-2',
        title: 'Anti-Hero',
        audio_url: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-3.mp3',
        cover_url: 'https://images.unsplash.com/photo-1493225457124-a3eb161ffa5f',
        track_number: 1,
        duration: 201,
      },
      {
        id: crypto.randomUUID(),
        artist_id: 'artist-3',
        title: 'Bad Guy',
        audio_url: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-4.mp3',
        cover_url: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819',
        track_number: 1,
        duration: 194,
      },
      {
        id: crypto.randomUUID(),
        artist_id: 'artist-5',
        title: 'Levitating',
        audio_url: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-5.mp3',
        cover_url: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745',
        track_number: 1,
        duration: 203,
      },
    ];

    const now = new Date().toISOString();
    for (const item of seedData) {
      this.tracks.set(item.id, {
        ...item,
        album_id: null,
        created_at: now,
        updated_at: now,
      });
    }
  }

  /**
   * Create a new track.
   * @param {object} data - { artist_id, album_id?, title, audio_url, cover_url?, track_number, duration? }
   * @returns {object} The created track
   */
  async create(data) {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    const isUuid = (str) =>
      typeof str === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str);
    const artistId = isUuid(data.artist_id) ? data.artist_id : crypto.randomUUID();

    if (data.artist_name && !this.artists.has(artistId)) {
      this.artists.set(artistId, data.artist_name);
    }

    const trackNumber =
      data.track_number !== undefined && data.track_number !== null
        ? parseInt(data.track_number, 10) || 1
        : 1;

    const track = {
      id,
      artist_id: artistId,
      album_id: data.album_id || null,
      title: data.title || 'Untitled Track',
      audio_url: data.audio_url || `/audio/${id}.mp3`,
      cover_url:
        data.cover_url ||
        'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4',
      track_number: trackNumber,
      duration: data.duration ? parseInt(data.duration, 10) : 210,
      created_at: now,
      updated_at: now,
    };

    this.tracks.set(id, track);
    return track;
  }

  /**
   * Return all tracks as TrackDTO[] with artist_name joined.
   * @returns {object[]}
   */
  async findAll() {
    const results = [];
    for (const track of this.tracks.values()) {
      results.push({
        id: track.id,
        title: track.title,
        artist_name: this.artists.get(track.artist_id) || 'Unknown Artist',
        audio_url: track.audio_url,
        cover_url: track.cover_url,
        track_number: track.track_number,
        duration: track.duration,
      });
    }
    return results;
  }

  /**
   * Return a single track with full details.
   * @param {string} id
   * @returns {object}
   */
  async findById(id) {
    const track = this.tracks.get(id);
    if (!track) {
      throw new NotFoundException(`Track with id "${id}" not found`);
    }
    return { ...track };
  }

  /**
   * Update track metadata.
   * @param {string} id
   * @param {object} data - { title?, track_number? }
   * @returns {object} The updated track
   */
  async update(id, data) {
    const track = this.tracks.get(id);
    if (!track) {
      throw new NotFoundException(`Track with id "${id}" not found`);
    }

    if (data.title !== undefined) {
      track.title = data.title;
    }
    if (data.track_number !== undefined) {
      track.track_number = data.track_number;
    }

    track.updated_at = new Date().toISOString();
    this.tracks.set(id, track);
    return { ...track };
  }

  /**
   * Remove a track.
   * @param {string} id
   */
  async delete(id) {
    const track = this.tracks.get(id);
    if (!track) {
      throw new NotFoundException(`Track with id "${id}" not found`);
    }
    this.tracks.delete(id);
  }

  async addFavorite(userId, trackId) {
    const key = `${userId}:${trackId}`;
    this.favorites.add(key);
    return { success: true, message: 'Track added to favorites', track_id: trackId };
  }

  async removeFavorite(userId, trackId) {
    const key = `${userId}:${trackId}`;
    this.favorites.delete(key);
    return { success: true, message: 'Track removed from favorites', track_id: trackId };
  }

  async search(query) {
    if (!query) return [];
    const q = query.toLowerCase();
    const results = [];
    for (const track of this.tracks.values()) {
      const artistName = this.artists.get(track.artist_id) || '';
      if (track.title.toLowerCase().includes(q) || artistName.toLowerCase().includes(q)) {
        results.push({
          id: track.id,
          title: track.title,
          artist_name: artistName,
          audio_url: track.audio_url,
          cover_url: track.cover_url,
          track_number: track.track_number,
          duration: track.duration,
        });
      }
    }
    return results;
  }
}
