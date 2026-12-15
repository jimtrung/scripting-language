import {
  Injectable,
  NotFoundException,
  ConflictException,
  UnauthorizedException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import crypto from 'crypto';
import { Op, isUuid } from '../database/orm';
import {
  User,
  Profile,
  Artist,
  ArtistApplication,
  Track,
  TrackStat,
  Playlist,
  PlaylistTrack,
  UserLikesTrack,
  UserFollowArtist,
  ListeningEvent,
} from '../database/models';
import { parseOptionalTimestamp } from '../database/timestamp';
import {
  resolveArtistAvatar,
  resolveStoredAvatar,
  uploadArtistAvatar,
} from './artist-image';
import { isSafeMediaUrl } from '../security/file-validation';

const DEFAULT_TRACK_COVER =
  'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function toPlain(item) {
  return item && typeof item.get === 'function' ? item.get({ plain: true }) : item;
}

function toUsername(name) {
  return (name || 'artist').toLowerCase().replace(/[^a-z0-9]/g, '') || 'artist';
}

function toArtistDTO(row) {
  const name = row.name || 'Artist';
  const profileAvatar = row.user?.profile?.avatar_url;
  const resolvedAvatar = profileAvatar || row.avatar_url;

  return {
    id: row.id,
    name,
    username: toUsername(name),
    avatar_url: resolveStoredAvatar(name, resolvedAvatar),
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
      await ArtistApplication.sync();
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

    const user = await User.findByPk(userId, {
      attributes: ['id', 'username', 'role'],
    });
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

    const existingPending = await ArtistApplication.findOne({
      where: { user_id: userId, status: 'pending' },
      attributes: ['id'],
    });
    if (existingPending) {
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

    const inserted = await ArtistApplication.create({
      user_id: userId,
      stage_name: stageName,
      bio,
      genre,
      portfolio_url: portfolioUrl,
      avatar_url: avatarUrl,
      status: 'pending',
    });

    return toPlain(inserted);
  }

  async getMyApplication(userId) {
    if (!isUuid(userId)) {
      throw new UnauthorizedException('Authentication is required');
    }

    const [appsModels, userModel, artistModel] = await Promise.all([
      ArtistApplication.findAll({
        where: { user_id: userId },
        include: [{ model: User, as: 'reviewer', attributes: ['username'] }],
        order: [['created_at', 'DESC']],
      }),
      User.findByPk(userId, { attributes: ['id', 'username', 'role'] }),
      Artist.findOne({
        where: { user_id: userId },
        include: [{ model: User, as: 'user', include: [{ model: Profile, as: 'profile' }] }],
      }),
    ]);

    const applications = appsModels.map((a) => {
      const plain = toPlain(a);
      return {
        ...plain,
        reviewer_username: plain.reviewer?.username || null,
      };
    });
    const latest = applications[0] || null;
    const artist = artistModel ? toArtistDTO(toPlain(artistModel)) : null;

    return {
      role: userModel?.role || 'listener',
      is_artist: userModel?.role === 'artist' || Boolean(artist),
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

    const existing = await Artist.findOne({
      where: { user_id: userId },
      include: [{ model: User, as: 'user', include: [{ model: Profile, as: 'profile' }] }],
    });
    if (existing) {
      return toArtistDTO(toPlain(existing));
    }

    const userModel = await User.findByPk(userId, {
      attributes: ['id', 'username', 'role'],
      include: [{ model: Profile, as: 'profile', attributes: ['name', 'avatar_url'] }],
    });
    if (!userModel) {
      throw new NotFoundException('User not found');
    }

    const user = toPlain(userModel);
    const displayName = user.profile?.name || user.username || 'Artist';
    const artistId = crypto.randomUUID();
    let avatarUrl = user.profile?.avatar_url || null;
    if (!avatarUrl) {
      const sourceAvatar = await resolveArtistAvatar(displayName);
      avatarUrl = sourceAvatar;
      try {
        avatarUrl = await uploadArtistAvatar(artistId, sourceAvatar);
      } catch (err) {
        console.warn('[artist] Avatar upload fallback:', err.message);
      }
    }

    const created = await Artist.create({
      id: artistId,
      user_id: userId,
      name: displayName,
      avatar_url: avatarUrl,
      is_verified: true,
    });

    return toArtistDTO(toPlain(created));
  }

  async getArtistProfileByUser(userId) {
    const artist = await this.getOrCreateArtistForUser(userId);
    const followersCount = await UserFollowArtist.count({
      where: { artist_id: artist.id },
    });
    return {
      ...artist,
      followers_count: Number(followersCount || 0),
      role: 'artist',
    };
  }

  async updateArtistProfileByUser(userId, data = {}) {
    const artist = await this.getOrCreateArtistForUser(userId);
    const name = data.name !== undefined ? String(data.name).trim() : undefined;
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

    const artistModel = await Artist.findByPk(artist.id);
    const patch = { updated_at: new Date() };
    if (name !== undefined) patch.name = name;
    if (bio !== undefined) patch.bio = bio;
    if (genre !== undefined) patch.genre = genre;
    if (avatarUrl !== undefined) patch.avatar_url = avatarUrl;

    const updated = await artistModel.update(patch);

    if (avatarUrl !== undefined) {
      const [profile, created] = await Profile.findOrCreate({
        where: { user_id: userId },
        defaults: {
          user_id: userId,
          name: name ?? artist.name,
          avatar_url: avatarUrl,
        },
      });
      if (!created) {
        await profile.update({ avatar_url: avatarUrl, updated_at: new Date() });
      }
    }

    return toArtistDTO(toPlain(updated));
  }

  // ----------------------------------------------------
  // Artist Stats
  // ----------------------------------------------------
  async getArtistStats(userId) {
    const artist = await this.getOrCreateArtistForUser(userId);

    const sixMonthsAgo = new Date();
    sixMonthsAgo.setUTCDate(1);
    sixMonthsAgo.setUTCHours(0, 0, 0, 0);
    sixMonthsAgo.setUTCMonth(sixMonthsAgo.getUTCMonth() - 5);

    const [
      followersCount,
      tracksModels,
      playlistsCount,
      recentFollowersModels,
    ] = await Promise.all([
      UserFollowArtist.count({ where: { artist_id: artist.id } }),
      Track.findAll({
        where: { artist_id: artist.id },
        include: [{ model: TrackStat, as: 'stats', required: false }],
        order: [['created_at', 'DESC']],
      }),
      Playlist.count({ where: { owner_id: userId } }),
      UserFollowArtist.findAll({
        where: { artist_id: artist.id },
        include: [
          {
            model: User,
            as: 'user',
            attributes: ['id', 'username'],
            include: [{ model: Profile, as: 'profile', attributes: ['name', 'avatar_url'] }],
          },
        ],
        order: [['created_at', 'DESC']],
        limit: 10,
      }),
    ]);

    const tracksPlain = tracksModels.map(toPlain);
    const trackIds = tracksPlain.map((t) => t.id);

    const [likesRows, listeningRows] = trackIds.length
      ? await Promise.all([
          UserLikesTrack.findAll({
            where: { track_id: { [Op.in]: trackIds } },
            attributes: ['track_id'],
          }),
          ListeningEvent.findAll({
            where: {
              track_id: { [Op.in]: trackIds },
              listened_at: { [Op.gte]: sixMonthsAgo },
            },
            attributes: ['listened_at'],
          }),
        ])
      : [[], []];

    const likesByTrack = new Map();
    for (const like of likesRows) {
      const tid = like.track_id;
      likesByTrack.set(tid, (likesByTrack.get(tid) || 0) + 1);
    }

    let totalPlays = 0;
    const enrichedTracks = tracksPlain.map((t) => {
      const playCount = Number(t.stats?.play_count || 0);
      totalPlays += playCount;
      return {
        id: t.id,
        title: t.title,
        cover_url: t.cover_url,
        audio_url: t.audio_url,
        duration: t.duration,
        track_number: t.track_number,
        is_premium_only: Boolean(t.is_premium_only),
        play_count: playCount,
        likes_count: likesByTrack.get(t.id) || 0,
        created_at: t.created_at,
      };
    });

    enrichedTracks.sort((a, b) => {
      if (b.play_count !== a.play_count) return b.play_count - a.play_count;
      if (b.likes_count !== a.likes_count) return b.likes_count - a.likes_count;
      return new Date(b.created_at) - new Date(a.created_at);
    });

    const monthlyMap = new Map();
    for (const ev of listeningRows) {
      const dt = new Date(ev.listened_at);
      const key = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
      if (!monthlyMap.has(key)) {
        monthlyMap.set(key, {
          key,
          month: MONTH_NAMES[dt.getUTCMonth()],
          plays: 0,
        });
      }
      monthlyMap.get(key).plays += 1;
    }

    const monthlyPlays = Array.from(monthlyMap.values())
      .sort((a, b) => a.key.localeCompare(b.key))
      .map(({ month, plays }) => ({ month, plays }));

    const recentFollowers = recentFollowersModels.map((f) => {
      const plain = toPlain(f);
      return {
        id: plain.user?.id || plain.user_id,
        username: plain.user?.username || null,
        name: plain.user?.profile?.name || plain.user?.username || null,
        avatar_url: plain.user?.profile?.avatar_url || null,
        followed_at: plain.created_at,
      };
    });

    return {
      artist,
      followers_count: Number(followersCount || 0),
      tracks_count: tracksPlain.length,
      playlists_count: Number(playlistsCount || 0),
      total_plays: totalPlays,
      total_likes: likesRows.length,
      top_tracks: enrichedTracks.slice(0, 10),
      recent_followers: recentFollowers,
      monthly_plays: monthlyPlays,
    };
  }

  // ----------------------------------------------------
  // Tracks Management (Artist)
  // ----------------------------------------------------
  async getArtistTracks(userId) {
    const artist = await this.getOrCreateArtistForUser(userId);
    const tracksModels = await Track.findAll({
      where: { artist_id: artist.id },
      include: [{ model: TrackStat, as: 'stats', required: false }],
      order: [
        ['created_at', 'DESC'],
        ['id', 'ASC'],
      ],
    });

    const tracksPlain = tracksModels.map(toPlain);
    const trackIds = tracksPlain.map((t) => t.id);
    const likesRows = trackIds.length
      ? await UserLikesTrack.findAll({
          where: { track_id: { [Op.in]: trackIds } },
          attributes: ['track_id'],
        })
      : [];

    const likesByTrack = new Map();
    for (const like of likesRows) {
      likesByTrack.set(like.track_id, (likesByTrack.get(like.track_id) || 0) + 1);
    }

    return tracksPlain.map((row) => ({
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
      play_count: Number(row.stats?.play_count || 0),
      likes_count: likesByTrack.get(row.id) || 0,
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

    const created = await Track.create({
      id,
      album_id: albumId,
      artist_id: artist.id,
      title,
      audio_url: audioUrl,
      cover_url: coverUrl,
      track_number: trackNumber,
      duration,
      is_premium_only: isPremiumOnly,
    });

    await TrackStat.findOrCreate({
      where: { track_id: id },
      defaults: { track_id: id, play_count: 0 },
    }).catch(() => {});

    return {
      ...toPlain(created),
      artist_name: artist.name,
      play_count: 0,
      likes_count: 0,
    };
  }

  async updateTrack(userId, role, trackId, data = {}) {
    if (!isUuid(trackId)) {
      throw new NotFoundException('Track not found');
    }

    const existing = await Track.findByPk(trackId, {
      include: [{ model: Artist, as: 'artist', attributes: ['user_id'] }],
    });
    if (!existing) {
      throw new NotFoundException('Track not found');
    }
    if (role !== 'admin' && existing.artist?.user_id !== userId) {
      throw new ForbiddenException('You do not have permission to edit this track');
    }

    const patch = { updated_at: new Date() };
    if (data.title !== undefined && String(data.title).trim()) {
      patch.title = String(data.title).trim();
    }
    if (data.track_number !== undefined) {
      patch.track_number = parseInt(data.track_number, 10) || 1;
    }
    if (data.duration !== undefined) {
      patch.duration = parseInt(data.duration, 10) || 0;
    }
    if (data.is_premium_only !== undefined) {
      patch.is_premium_only = Boolean(data.is_premium_only);
    } else if (data.isPremiumOnly !== undefined) {
      patch.is_premium_only = Boolean(data.isPremiumOnly);
    }

    const updated = await existing.update(patch);
    return toPlain(updated);
  }

  async deleteTrack(userId, role, trackId) {
    if (!isUuid(trackId)) {
      throw new NotFoundException('Track not found');
    }

    const existing = await Track.findByPk(trackId, {
      include: [{ model: Artist, as: 'artist', attributes: ['user_id'] }],
    });
    if (!existing) {
      throw new NotFoundException('Track not found');
    }
    if (role !== 'admin' && existing.artist?.user_id !== userId) {
      throw new ForbiddenException('You do not have permission to delete this track');
    }

    const coverUrl = existing.cover_url || null;
    await existing.destroy();
    return {
      message: 'Track deleted successfully',
      id: trackId,
      cover_url: coverUrl,
    };
  }

  // ----------------------------------------------------
  // Playlists Management (Artist)
  // ----------------------------------------------------
  async getArtistPlaylists(userId) {
    if (!isUuid(userId)) {
      throw new UnauthorizedException('Authentication is required');
    }

    const playlists = await Playlist.findAll({
      where: { owner_id: userId },
      include: [{ model: User, as: 'owner', attributes: ['username'] }],
      order: [
        ['created_at', 'DESC'],
        ['id', 'ASC'],
      ],
    });

    const plainPlaylists = playlists.map(toPlain);
    const playlistIds = plainPlaylists.map((p) => p.id);
    const ptRows = playlistIds.length
      ? await PlaylistTrack.findAll({
          where: { playlist_id: { [Op.in]: playlistIds } },
          attributes: ['playlist_id'],
        })
      : [];

    const countByPlaylist = new Map();
    for (const pt of ptRows) {
      countByPlaylist.set(pt.playlist_id, (countByPlaylist.get(pt.playlist_id) || 0) + 1);
    }

    return plainPlaylists.map((p) => ({
      id: p.id,
      owner_id: p.owner_id,
      owner_name: p.owner?.username || null,
      name: p.name,
      is_public: p.is_public,
      created_at: p.created_at,
      updated_at: p.updated_at,
      track_count: countByPlaylist.get(p.id) || 0,
    }));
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
    const created = await Playlist.create({
      owner_id: userId,
      name,
      is_public: Boolean(isPublic),
    });

    const playlist = toPlain(created);
    const trackIds = Array.isArray(data.track_ids)
      ? data.track_ids
      : Array.isArray(data.trackIds)
        ? data.trackIds
        : [];

    let addedCount = 0;
    for (let i = 0; i < trackIds.length; i += 1) {
      const tid = trackIds[i];
      if (!isUuid(tid)) continue;
      const trackExists = await Track.findByPk(tid, { attributes: ['id'] });
      if (!trackExists) continue;
      await PlaylistTrack.findOrCreate({
        where: { playlist_id: playlist.id, track_id: tid },
        defaults: { playlist_id: playlist.id, track_id: tid, position: i + 1 },
      });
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

    const existing = await Playlist.findByPk(playlistId, {
      attributes: ['id', 'owner_id'],
    });
    if (!existing) {
      throw new NotFoundException('Playlist not found');
    }
    if (existing.owner_id !== userId) {
      throw new ForbiddenException('Only the owner of this playlist can delete it');
    }

    await existing.destroy();
    return { message: 'Playlist deleted successfully', id: playlistId };
  }

  // ----------------------------------------------------
  // Artist Directory & Follow
  // ----------------------------------------------------
  async createArtist(name, userId, createdAt = null) {
    const artistId = crypto.randomUUID();
    const artistName = name || 'Artist';
    const ownerId = isUuid(userId) ? userId : null;
    const resolvedCreatedAt = parseOptionalTimestamp(createdAt);
    const now = resolvedCreatedAt ? new Date(resolvedCreatedAt) : new Date();
    const sourceAvatar = await resolveArtistAvatar(artistName);

    let avatarUrl = sourceAvatar;
    try {
      avatarUrl = await uploadArtistAvatar(artistId, sourceAvatar);
    } catch (err) {
      console.warn('[artist] Avatar upload fallback:', err.message);
    }

    const created = await Artist.create({
      id: artistId,
      name: artistName,
      avatar_url: avatarUrl,
      is_verified: false,
      user_id: ownerId,
      created_at: now,
      updated_at: now,
    });

    return toArtistDTO(toPlain(created));
  }

  async findAll(page = 1, pageSize = 20) {
    const p = Math.max(parseInt(page, 10) || 1, 1);
    const ps = Math.min(Math.max(parseInt(pageSize, 10) || 20, 1), 100);

    const artists = await Artist.findAll({
      include: [{ model: User, as: 'user', include: [{ model: Profile, as: 'profile' }] }],
      order: [
        ['created_at', 'ASC'],
        ['id', 'ASC'],
      ],
      limit: ps,
      offset: (p - 1) * ps,
    });

    const plainArtists = artists.map(toPlain);
    const artistIds = plainArtists.map((a) => a.id);
    const followRows = artistIds.length
      ? await UserFollowArtist.findAll({
          where: { artist_id: { [Op.in]: artistIds } },
          attributes: ['artist_id'],
        })
      : [];

    const countByArtist = new Map();
    for (const f of followRows) {
      countByArtist.set(f.artist_id, (countByArtist.get(f.artist_id) || 0) + 1);
    }

    return plainArtists.map((a) =>
      toArtistDTO({ ...a, followers_count: countByArtist.get(a.id) || 0 }),
    );
  }

  async findById(id) {
    if (!isUuid(id)) {
      throw new NotFoundException('Artist not found');
    }

    const artist = await Artist.findByPk(id, {
      include: [{ model: User, as: 'user', include: [{ model: Profile, as: 'profile' }] }],
    });
    if (!artist) {
      throw new NotFoundException('Artist not found');
    }

    const followersCount = await UserFollowArtist.count({
      where: { artist_id: artist.id },
    });

    return toArtistDTO({ ...toPlain(artist), followers_count: followersCount });
  }

  async getPublicArtistTracks(artistId) {
    if (!isUuid(artistId)) {
      return [];
    }

    const artist = await Artist.findOne({
      where: { [Op.or]: [{ id: artistId }, { user_id: artistId }] },
      attributes: ['id', 'name'],
    });
    if (!artist) {
      return [];
    }

    const tracks = await Track.findAll({
      where: { artist_id: artist.id },
      include: [{ model: TrackStat, as: 'stats', required: false }],
      order: [['created_at', 'DESC']],
    });

    return tracks.map((t) => {
      const plain = toPlain(t);
      return {
        id: plain.id,
        album_id: plain.album_id,
        artist_id: plain.artist_id,
        artist_name: artist.name,
        title: plain.title,
        audio_url: plain.audio_url,
        cover_url: plain.cover_url,
        track_number: plain.track_number,
        duration: plain.duration,
        is_premium_only: Boolean(plain.is_premium_only),
        created_at: plain.created_at,
        updated_at: plain.updated_at,
        play_count: Number(plain.stats?.play_count || 0),
        likes_count: Number(plain.stats?.likes_count || 0),
      };
    });
  }

  async getPublicArtistPlaylists(artistId, requesterId = null) {
    if (!isUuid(artistId)) {
      return [];
    }

    const artist = await Artist.findOne({
      where: { [Op.or]: [{ id: artistId }, { user_id: artistId }] },
      attributes: ['id', 'user_id', 'name'],
    });
    if (!artist || !artist.user_id) {
      return [];
    }

    const includePrivate = Boolean(requesterId && requesterId === artist.user_id);
    const where = { owner_id: artist.user_id };
    if (!includePrivate) {
      where.is_public = true;
    }

    const playlists = await Playlist.findAll({
      where,
      include: [
        {
          model: User,
          as: 'owner',
          attributes: ['username'],
          include: [{ model: Profile, as: 'profile', attributes: ['name'] }],
        },
      ],
      order: [['created_at', 'DESC']],
    });

    if (playlists.length === 0) {
      return [];
    }

    const plainPlaylists = playlists.map(toPlain);
    const playlistIds = plainPlaylists.map((p) => p.id);
    const ptRows = await PlaylistTrack.findAll({
      where: { playlist_id: { [Op.in]: playlistIds } },
      include: [
        {
          model: Track,
          as: 'track',
          required: true,
          include: [{ model: Artist, as: 'artist', attributes: ['name'] }],
        },
      ],
      order: [['position', 'ASC']],
    });

    const tracksByPlaylist = new Map();
    for (const item of ptRows) {
      const pt = toPlain(item);
      const t = pt.track;
      if (!tracksByPlaylist.has(pt.playlist_id)) {
        tracksByPlaylist.set(pt.playlist_id, []);
      }
      tracksByPlaylist.get(pt.playlist_id).push({
        position: pt.position,
        track: {
          id: t.id,
          title: t.title,
          artist_name: t.artist?.name || artist.name || 'Artist',
          audio_url: t.audio_url,
          cover_url: t.cover_url,
          track_number: t.track_number,
          duration: t.duration,
          is_premium_only: Boolean(t.is_premium_only),
        },
      });
    }

    return plainPlaylists.map((pl) => ({
      id: pl.id,
      name: pl.name,
      is_public: pl.is_public,
      owner_id: pl.owner_id,
      owner_name: pl.owner?.profile?.name || pl.owner?.username || artist.name || 'Artist',
      created_at: pl.created_at,
      updated_at: pl.updated_at,
      tracks: tracksByPlaylist.get(pl.id) || [],
    }));
  }

  async follow(userId, artistId, createdAt = null) {
    if (!isUuid(userId)) {
      throw new UnauthorizedException('Authentication is required');
    }
    if (!isUuid(artistId)) {
      throw new NotFoundException('Artist not found');
    }

    const artist = await Artist.findOne({
      where: { [Op.or]: [{ id: artistId }, { user_id: artistId }] },
      attributes: ['id', 'user_id'],
    });
    if (!artist) {
      throw new NotFoundException('Artist not found');
    }

    const resolvedArtistId = artist.id;
    if (artist.user_id && artist.user_id === userId) {
      throw new BadRequestException('You cannot follow your own artist profile');
    }

    const resolvedCreatedAt = parseOptionalTimestamp(createdAt);

    try {
      await UserFollowArtist.create({
        user_id: userId,
        artist_id: resolvedArtistId,
        created_at: resolvedCreatedAt ? new Date(resolvedCreatedAt) : new Date(),
      });
    } catch (err) {
      const pgCode = err?.original?.code || err?.parent?.code || err?.code;
      if (pgCode === '23505' || err?.name === 'SequelizeUniqueConstraintError') {
        throw new ConflictException('Already following this artist');
      }
      throw err;
    }

    const [followersCount, followingCount] = await Promise.all([
      UserFollowArtist.count({ where: { artist_id: resolvedArtistId } }),
      UserFollowArtist.count({ where: { user_id: userId } }),
    ]);

    return {
      message: 'Successfully followed artist',
      artist_id: resolvedArtistId,
      followers_count: Number(followersCount || 0),
      following_count: Number(followingCount || 0),
    };
  }

  async unfollow(userId, artistId) {
    if (!isUuid(userId)) {
      throw new UnauthorizedException('Authentication is required');
    }
    if (!isUuid(artistId)) {
      throw new NotFoundException('Artist not found');
    }

    const artist = await Artist.findOne({
      where: { [Op.or]: [{ id: artistId }, { user_id: artistId }] },
      attributes: ['id'],
    });
    const resolvedArtistId = artist?.id || artistId;

    const deletedCount = await UserFollowArtist.destroy({
      where: { user_id: userId, artist_id: resolvedArtistId },
    });

    if (!deletedCount) {
      throw new NotFoundException('Not following this artist');
    }

    const [followersCount, followingCount] = await Promise.all([
      UserFollowArtist.count({ where: { artist_id: resolvedArtistId } }),
      UserFollowArtist.count({ where: { user_id: userId } }),
    ]);

    return {
      message: 'Successfully unfollowed artist',
      artist_id: resolvedArtistId,
      followers_count: Number(followersCount || 0),
      following_count: Number(followingCount || 0),
    };
  }

  async checkFollowStatus(userId, artistId) {
    if (!isUuid(userId) || !isUuid(artistId)) {
      return { is_following: false };
    }

    const artist = await Artist.findOne({
      where: { [Op.or]: [{ id: artistId }, { user_id: artistId }] },
      attributes: ['id'],
    });
    if (!artist) {
      return { is_following: false };
    }

    const found = await UserFollowArtist.findOne({
      where: { user_id: userId, artist_id: artist.id },
      attributes: ['user_id'],
    });

    return { is_following: Boolean(found) };
  }
}
