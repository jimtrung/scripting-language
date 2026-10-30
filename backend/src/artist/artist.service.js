import { Injectable, NotFoundException, ConflictException } from '@nestjs/common';
import crypto from 'crypto';

const artists = new Map();
const userFollowArtist = new Map(); // key: `${userId}:${artistId}`

// Seed sample artists
const seedArtists = [
  {
    id: crypto.randomUUID(),
    name: 'Taylor Swift',
    username: 'taylorswift',
    avatar_url: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4',
    is_verified: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: crypto.randomUUID(),
    name: 'The Weeknd',
    username: 'theweeknd',
    avatar_url: 'https://images.unsplash.com/photo-1493225457124-a3eb161ffa5f',
    is_verified: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: crypto.randomUUID(),
    name: 'Billie Eilish',
    username: 'billieeilish',
    avatar_url: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819',
    is_verified: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: crypto.randomUUID(),
    name: 'Kendrick Lamar',
    username: 'kendricklamar',
    avatar_url: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745',
    is_verified: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: crypto.randomUUID(),
    name: 'Indie Rising',
    username: 'indierising',
    avatar_url: 'https://images.unsplash.com/photo-1487180144351-b8472da7d491',
    is_verified: false,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
];

for (const artist of seedArtists) {
  artists.set(artist.id, artist);
}

@Injectable()
export class ArtistService {
  createArtist(name, userId) {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const artist = {
      id,
      name: name || 'Artist',
      username: (name || 'artist').toLowerCase().replace(/\s+/g, ''),
      avatar_url: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4',
      is_verified: false,
      user_id: userId || null,
      created_at: now,
      updated_at: now,
    };
    artists.set(id, artist);
    return artist;
  }

  findAll(page = 1, pageSize = 20) {
    const allArtists = Array.from(artists.values());
    const start = (page - 1) * pageSize;
    const end = start + pageSize;
    return allArtists.slice(start, end);
  }

  findById(id) {
    const artist = artists.get(id);
    if (!artist) {
      throw new NotFoundException('Artist not found');
    }
    return artist;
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

  follow(userId, artistId) {
    const artist = artists.get(artistId);
    if (!artist) {
      throw new NotFoundException('Artist not found');
    }

    const key = `${userId}:${artistId}`;
    if (userFollowArtist.has(key)) {
      throw new ConflictException('Already following this artist');
    }

    userFollowArtist.set(key, {
      user_id: userId,
      artist_id: artistId,
      created_at: new Date().toISOString(),
    });

    return { message: 'Successfully followed artist', artist_id: artistId };
  }

  unfollow(userId, artistId) {
    const artist = artists.get(artistId);
    if (!artist) {
      throw new NotFoundException('Artist not found');
    }

    const key = `${userId}:${artistId}`;
    if (!userFollowArtist.has(key)) {
      throw new NotFoundException('Not following this artist');
    }

    userFollowArtist.delete(key);

    return { message: 'Successfully unfollowed artist', artist_id: artistId };
  }

  checkFollowStatus(userId, artistId) {
    const key = `${userId}:${artistId}`;
    return { is_following: userFollowArtist.has(key) };
  }
}
