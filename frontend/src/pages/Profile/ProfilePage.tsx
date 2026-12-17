import { useState, useEffect, useMemo, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { authApi } from '../../api/auth.api';
import { artistApi } from '../../api/artist.api';
import { messagingApi } from '../../api/messaging.api';
import { mapPlaylistDTOToPlaylist } from '../../api/playlist.api';
import { getCoverUrl } from '../../utils/urlUtil';
import { Icon } from '../../components/Icons/Icons';
import PlaylistCard from '../../components/Shared/PlaylistCard';
import TrackRow from '../../components/Shared/TrackRow';
import Button from '../../components/Shared/Button';
import Modal from '../../components/Shared/Modal';
import Alert from '../../components/common/Alert';
import CachedImage from '../../components/Shared/CachedImage';
import { fallbackArtwork } from '../../utils/artwork';
import styles from './ProfilePage.module.css';
import { useAuth } from '../../hooks/useAuth';
import { useCatalogue } from '../../hooks/useCatalogue';
import { normalizeProfile } from '../../utils/profile';
import type { Playlist, Track } from '../../types';

const ProfilePage = () => {
  const { t, i18n } = useTranslation();
  const { username } = useParams<{ username: string }>();
  const { getProfile, patchCachedProfile, profile: authProfile, user, logout } = useAuth();
  const { playlists: cataloguePlaylists, tracks: catalogueTracks } = useCatalogue();
  const navigate = useNavigate();

  const [displayedProfile, setDisplayedProfile] = useState<any>(null);
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [activeTab, setActiveTab] = useState<'tracks' | 'playlists'>('playlists');
  const [artistTracks, setArtistTracks] = useState<Track[]>([]);
  const [artistPlaylists, setArtistPlaylists] = useState<Playlist[]>([]);
  const [loadingArtistContent, setLoadingArtistContent] = useState(false);
  const [isFollowing, setIsFollowing] = useState(false);
  const [isFollowPending, setIsFollowPending] = useState(false);
  const [isMessagePending, setIsMessagePending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const [showLogoutModal, setShowLogoutModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [editingProfile, setEditingProfile] = useState({
    name: '',
    bio: '',
    avatar: null as File | null,
  });
  const [isUpdating, setIsUpdating] = useState(false);
  const linkCopyTimer = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    const fetchProfile = async () => {
      setLoadingProfile(true);
      try {
        if (!username || username === 'me' || username === authProfile?.username) {
          if (authProfile) {
            setDisplayedProfile(authProfile);
            setLoadingProfile(false);
          }
          const fresh = await getProfile(true);
          if (!cancelled && fresh) {
            setDisplayedProfile(fresh);
          }
        } else {
          const fetchedProfile = await authApi.getProfileByUsername(username);
          const normalized = normalizeProfile(fetchedProfile);
          if (normalized?.avatarUrl) {
            normalized.avatarUrl = getCoverUrl(normalized.avatarUrl) || normalized.avatarUrl;
          }
          if (!cancelled) {
            setDisplayedProfile(normalized);
          }
        }
      } catch (error) {
        console.error('Failed to fetch profile:', error);
        if (!cancelled && !authProfile) {
          setDisplayedProfile(null);
        }
      } finally {
        if (!cancelled) {
          setLoadingProfile(false);
        }
      }
    };

    fetchProfile();
    return () => {
      cancelled = true;
    };
  }, [username, authProfile?.username]);

  const profile = displayedProfile;
  const isCurrentUser = !!(
    profile &&
    authProfile &&
    ((authProfile.userId && profile.userId && authProfile.userId === profile.userId) ||
      (authProfile.userId && profile.id && authProfile.userId === profile.id) ||
      (authProfile.username && profile.username && authProfile.username === profile.username))
  );

  const isArtistProfile = Boolean(profile?.role === 'artist' || profile?.artistId);

  const followTargetId = isArtistProfile
    ? profile?.artistId || profile?.id || profile?.userId
    : profile?.userId || profile?.id;

  // Set default tab: artists open on Tracks, regular users open on Playlists
  useEffect(() => {
    if (!profile) return;
    setActiveTab(isArtistProfile ? 'tracks' : 'playlists');
  }, [profile?.id, isArtistProfile]);

  // Fetch artist tracks & playlists for artist profiles
  useEffect(() => {
    if (!profile || !isArtistProfile || !followTargetId) {
      setArtistTracks([]);
      setArtistPlaylists([]);
      return;
    }

    let cancelled = false;
    setLoadingArtistContent(true);
    Promise.all([
      artistApi.getPublicArtistTracks(followTargetId).catch(() => []),
      artistApi.getPublicArtistPlaylists(followTargetId).catch(() => []),
    ])
      .then(([tracksRes, playlistsRes]) => {
        if (cancelled) return;
        const mappedTracks: Track[] = tracksRes.map((tr) => ({
          id: tr.id,
          title: tr.title,
          artistId: tr.artistId,
          artistName: tr.artistName || profile.name || profile.username,
          audioUrl: tr.audioUrl,
          coverUrl: tr.coverUrl,
          trackNumber: tr.trackNumber || 1,
          duration: tr.duration || 0,
          isPremiumOnly: tr.isPremiumOnly,
          createdAt: tr.createdAt || new Date().toISOString(),
          updatedAt: tr.updatedAt || new Date().toISOString(),
        }));
        const mappedPlaylists: Playlist[] = playlistsRes.map((pl) =>
          mapPlaylistDTOToPlaylist({
            ...pl,
            tracks: Array.isArray(pl.tracks) ? pl.tracks : [],
          }),
        );
        setArtistTracks(mappedTracks);
        setArtistPlaylists(mappedPlaylists);
      })
      .finally(() => {
        if (!cancelled) setLoadingArtistContent(false);
      });

    return () => {
      cancelled = true;
    };
  }, [profile?.id, isArtistProfile, followTargetId]);

  useEffect(() => {
    if (profile && !isCurrentUser && isArtistProfile && followTargetId) {
      artistApi
        .checkFollowStatus(followTargetId)
        .then((status) => setIsFollowing(status))
        .catch((err) => console.error('Could not check follow status', err));
    } else {
      setIsFollowing(false);
    }
  }, [profile, isCurrentUser, isArtistProfile, followTargetId]);

  const profileTracks: Track[] = useMemo(() => {
    if (!profile) return [];
    if (artistTracks.length > 0) return artistTracks;
    if (!isArtistProfile) return [];
    const targetArtistIds = new Set(
      [profile.artistId, profile.id, profile.userId].filter(Boolean),
    );
    const targetName = (profile.name || '').toLowerCase();
    return catalogueTracks.filter(
      (tr) =>
        (tr.artistId && targetArtistIds.has(tr.artistId)) ||
        (targetName && (tr.artistName || '').toLowerCase() === targetName),
    );
  }, [profile, artistTracks, isArtistProfile, catalogueTracks]);

  const profilePlaylists: Playlist[] = useMemo(() => {
    if (!profile) return [];
    const ownerIds = new Set([profile.userId, profile.id].filter(Boolean));
    const fromCatalogue = cataloguePlaylists.filter(
      (pl) =>
        pl.ownerId &&
        ownerIds.has(pl.ownerId) &&
        (isCurrentUser || (pl as any).isPublic !== false),
    );

    const byId = new Map<string, Playlist>();
    for (const pl of artistPlaylists) {
      byId.set(pl.id, pl);
    }
    for (const pl of fromCatalogue) {
      if (!byId.has(pl.id)) {
        byId.set(pl.id, pl);
      }
    }
    return Array.from(byId.values());
  }, [profile, artistPlaylists, cataloguePlaylists, isCurrentUser]);

  useEffect(() => {
    return () => {
      if (linkCopyTimer.current) window.clearTimeout(linkCopyTimer.current);
    };
  }, []);

  if (loadingProfile) {
    return (
      <div className={styles.notFound} role="status" aria-live="polite">
        <p className={styles.overline}>{t('profile.title')}</p>
        <h2>{t('profile.loading')}</h2>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className={styles.notFound}>
        <Icon name="User" size={56} />
        <h2>{t('profile.notFound')}</h2>
        <Button onClick={() => navigate('/')}>{t('profile.backHome')}</Button>
      </div>
    );
  }

  const targetId = profile.userId || profile.id;

  const handleFollow = async () => {
    setIsFollowPending(true);
    setActionError(null);
    try {
      if (isFollowing) {
        const res = await artistApi.unfollowArtist(followTargetId);
        setIsFollowing(false);
        setDisplayedProfile((prev: any) => ({
          ...prev,
          followers:
            typeof res?.followersCount === 'number'
              ? res.followersCount
              : Math.max((prev?.followers || 0) - 1, 0),
        }));
        if (typeof res?.followingCount === 'number') {
          patchCachedProfile({ following: res.followingCount });
        } else if (authProfile) {
          patchCachedProfile({ following: Math.max((authProfile.following || 0) - 1, 0) });
        }
      } else {
        const res = await artistApi.followArtist(followTargetId);
        setIsFollowing(true);
        setDisplayedProfile((prev: any) => ({
          ...prev,
          followers:
            typeof res?.followersCount === 'number'
              ? res.followersCount
              : (prev?.followers || 0) + 1,
        }));
        if (typeof res?.followingCount === 'number') {
          patchCachedProfile({ following: res.followingCount });
        } else if (authProfile) {
          patchCachedProfile({ following: (authProfile.following || 0) + 1 });
        }
      }
      // Re-sync cached auth profile in background
      getProfile(true).catch(() => {});
    } catch (err) {
      console.error('Failed to toggle follow status', err);
      setActionError('Failed to update follow status. Please try again.');
    } finally {
      setIsFollowPending(false);
    }
  };

  const handleStartMessage = async () => {
    if (!profile || isCurrentUser || isMessagePending) return;
    setIsMessagePending(true);
    setActionError(null);
    try {
      const payload = profile.userId
        ? { targetUserId: profile.userId }
        : profile.username
          ? { username: profile.username }
          : { artistId: profile.artistId || profile.id };
      const conv = await messagingApi.createOrGetConversation(payload);
      navigate(`/messages/${conv.id}`);
    } catch (err: any) {
      setActionError(
        err?.response?.data?.message || 'Unable to start a conversation with this user.',
      );
    } finally {
      setIsMessagePending(false);
    }
  };

  const handleCopyLink = async () => {
    setActionError(null);
    try {
      await navigator.clipboard.writeText(window.location.href);
      setLinkCopied(true);
      if (linkCopyTimer.current) window.clearTimeout(linkCopyTimer.current);
      linkCopyTimer.current = window.setTimeout(() => setLinkCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy profile link', err);
      setActionError('Could not copy the link. Please copy it from the address bar.');
    }
  };

  const handleLogout = async () => {
    setShowLogoutModal(false);
    await logout();
    navigate('/signin');
  };

  const handleEditProfile = () => {
    setEditingProfile({
      name: profile.name || '',
      bio: profile.bio || '',
      avatar: null,
    });
    setShowEditModal(true);
  };

  const handleSaveProfile = async () => {
    setIsUpdating(true);
    setActionError(null);
    try {
      const formData = new FormData();
      if (editingProfile.name) formData.append('name', editingProfile.name);
      formData.append('bio', editingProfile.bio);
      if (editingProfile.avatar) formData.append('avatar', editingProfile.avatar);

      await authApi.updateProfile(formData as any);
      const refreshed = await getProfile(true);
      if (refreshed) {
        setDisplayedProfile(refreshed);
      }
      setShowEditModal(false);
    } catch (error) {
      console.error('Failed to update profile:', error);
      setActionError('Failed to update profile. Please try again.');
    } finally {
      setIsUpdating(false);
    }
  };

  const tabs = isArtistProfile
    ? [
        { id: 'tracks' as const, label: i18n.language === 'vi' ? 'Bài hát' : 'Tracks', count: profileTracks.length },
        { id: 'playlists' as const, label: t('common.playlists'), count: profilePlaylists.length },
      ]
    : [
        { id: 'playlists' as const, label: t('common.playlists'), count: profilePlaylists.length },
      ];

  const memberSince = profile.createdAt
    ? new Intl.DateTimeFormat(i18n.language || 'en', { month: 'long', year: 'numeric' }).format(
        new Date(profile.createdAt),
      )
    : null;

  const roleLabel = profile.role ?? 'listener';
  const isPrivilegedViewer =
    authProfile?.role === 'admin' || authProfile?.role === 'moderator';
  const email: string | undefined = isCurrentUser
    ? user?.email || profile.email || undefined
    : isPrivilegedViewer
      ? profile.email || undefined
      : undefined;

  return (
    <div className={styles.page}>
      {/* Profile header */}
      <header className={styles.header}>
        <div className={styles.avatarLarge}>
          {profile.avatarUrl ? (
            <CachedImage
              src={profile.avatarUrl}
              fallbackSrc={fallbackArtwork(profile.userId || profile.id || profile.username)}
              alt={profile.name || profile.username}
              fallbackIcon="User"
              iconSize={48}
              width={112}
              height={112}
              sizes="112px"
              priority
              className={styles.avatarImgWrap}
            />
          ) : (
            <span className={styles.avatarInitial} aria-hidden="true">
              {profile.name?.charAt(0).toUpperCase() || '?'}
            </span>
          )}
        </div>

        <div className={styles.profileInfo}>
          <p className={styles.overline}>
            {t('profile.title')}
            {isCurrentUser && <span className={styles.youChip}> · {i18n.language === 'vi' ? 'BẠN' : 'YOU'}</span>}
          </p>

          <h1 className={styles.displayName}>{profile.name}</h1>
          <p className={styles.username}>@{profile.username}</p>

          {(profile.isVerified || profile.isPremium) && (
            <div className={styles.badges}>
              {profile.isVerified && (
                <span className={`${styles.badge} ${styles.badgeVerified}`}>
                  <Icon name="Check" size={13} />
                  {t('profile.verified')}
                </span>
              )}
              {profile.isPremium && (
                <span className={`${styles.badge} ${styles.badgePremium}`}>
                  <Icon name="Headphones" size={13} />
                  {t('profile.premium')}
                </span>
              )}
            </div>
          )}

          {memberSince && (
            <p className={styles.memberSince}>
              <Icon name="Clock" size={13} />
              <span>
                {i18n.language === 'vi' ? `Tham gia ${memberSince}` : `Joined ${memberSince}`}
              </span>
            </p>
          )}

          {profile.bio && <p className={styles.bio}>{profile.bio}</p>}

          <dl className={styles.stats}>
            <div className={styles.stat}>
              <dt className="visually-hidden">{t('profile.followers')}</dt>
              <dd className={styles.statValue}>{profile.followers || 0}</dd>
              <dd className={styles.statLabel}>{t('profile.followersLabel')}</dd>
            </div>
            <div className={styles.stat}>
              <dt className="visually-hidden">{t('profile.following')}</dt>
              <dd className={styles.statValue}>{profile.following || 0}</dd>
              <dd className={styles.statLabel}>{t('profile.followingLabel')}</dd>
            </div>
            {isArtistProfile && (
              <div className={styles.stat}>
                <dt className="visually-hidden">{i18n.language === 'vi' ? 'Bài hát' : 'Tracks'}</dt>
                <dd className={styles.statValue}>{profileTracks.length}</dd>
                <dd className={styles.statLabel}>{i18n.language === 'vi' ? 'Bài hát' : 'Tracks'}</dd>
              </div>
            )}
            <div className={styles.stat}>
              <dt className="visually-hidden">{t('common.playlists')}</dt>
              <dd className={styles.statValue}>{profilePlaylists.length}</dd>
              <dd className={styles.statLabel}>{t('profile.playlistsLabel')}</dd>
            </div>
          </dl>

          <div className={styles.actions}>
            {isCurrentUser ? (
              <>
                <Button variant="outline" onClick={handleEditProfile}>
                  {t('profile.editProfile')}
                </Button>
                <Button variant="ghost" onClick={() => setShowLogoutModal(true)}>
                  <Icon name="SignIn" size={18} />
                  {t('profile.logout')}
                </Button>
              </>
            ) : (
              <>
                {isArtistProfile && (
                  <Button
                    variant={isFollowing ? 'outline' : 'primary'}
                    onClick={handleFollow}
                    disabled={isFollowPending}
                    aria-pressed={isFollowing}
                  >
                    {isFollowing ? t('profile.unfollow') : t('profile.follow')}
                  </Button>
                )}
                <Button
                  variant={isArtistProfile ? 'outline' : 'primary'}
                  onClick={handleStartMessage}
                  disabled={isMessagePending}
                >
                  <Icon name="Message" size={16} />
                  {isMessagePending ? 'Opening…' : t('profile.message')}
                </Button>
                <button
                  type="button"
                  className={styles.iconAction}
                  onClick={handleCopyLink}
                  aria-label={t('profile.copyLink')}
                  title={linkCopied ? t('profile.linkCopied') : t('profile.copyLink')}
                >
                  <Icon name={linkCopied ? 'Check' : 'Copy'} size={20} />
                </button>
              </>
            )}
          </div>

          {actionError && (
            <div className={styles.actionAlert}>
              <Alert variant="error">{actionError}</Alert>
            </div>
          )}
        </div>
      </header>

      <div className={`${styles.bodyGrid} ${!isPrivilegedViewer ? styles.bodyGridSingle : ''}`}>
        <div className={styles.mainCol}>
          {/* Tabs */}
          <div className={styles.tabs} role="tablist" aria-label={t('profile.title')}>
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`profile-tab-${tab.id}`}
                aria-selected={activeTab === tab.id}
                aria-controls={`profile-panel-${tab.id}`}
                className={`${styles.tab} ${activeTab === tab.id ? styles.active : ''}`}
                onClick={() => setActiveTab(tab.id)}
              >
                {tab.label}
                <span className={styles.tabCount}>{tab.count}</span>
              </button>
            ))}
          </div>

          <div className={styles.content}>
            {activeTab === 'tracks' && isArtistProfile && (
              <div
                id="profile-panel-tracks"
                role="tabpanel"
                aria-labelledby="profile-tab-tracks"
              >
                {loadingArtistContent ? (
                  <div className={styles.empty}>
                    <p>{t('profile.loading')}</p>
                  </div>
                ) : profileTracks.length > 0 ? (
                  <div className={styles.trackList}>
                    {profileTracks.map((track, idx) => (
                      <TrackRow key={track.id} track={track} index={idx + 1} />
                    ))}
                  </div>
                ) : (
                  <div className={styles.empty}>
                    <Icon name="Music" size={48} />
                    <p>
                      {i18n.language === 'vi'
                        ? 'Nghệ sĩ chưa có bài hát nào.'
                        : 'No tracks published yet.'}
                    </p>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'playlists' && (
              <div
                id="profile-panel-playlists"
                role="tabpanel"
                aria-labelledby="profile-tab-playlists"
              >
                {loadingArtistContent && isArtistProfile && profilePlaylists.length === 0 ? (
                  <div className={styles.empty}>
                    <p>{t('profile.loading')}</p>
                  </div>
                ) : profilePlaylists.length > 0 ? (
                  <div className={styles.playlistGrid}>
                    {profilePlaylists.map((playlist) => (
                      <PlaylistCard key={playlist.id} playlist={playlist} />
                    ))}
                  </div>
                ) : (
                  <div className={styles.empty}>
                    <Icon name="Playlist" size={48} />
                    <p>{t('profile.noPlaylists')}</p>
                    {isCurrentUser && (
                      <Button variant="primary" onClick={() => navigate('/library')}>
                        <Icon name="Plus" size={18} />
                        {i18n.language === 'vi' ? 'Tạo danh sách phát' : 'Create a playlist'}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Account panel — admins and moderators only */}
        {isPrivilegedViewer && (
          <aside className={styles.accountPanel} aria-labelledby="account-heading">
            <h2 id="account-heading" className={styles.panelTitle}>
              {t('profile.account')}
            </h2>
            <dl className={styles.accountList}>
              {email && (
                <div className={styles.accountRow}>
                  <dt>{t('profile.email')}</dt>
                  <dd>{email}</dd>
                </div>
              )}
              <div className={styles.accountRow}>
                <dt>{t('profile.role')}</dt>
                <dd className={styles.roleValue}>{roleLabel}</dd>
              </div>
              {memberSince && (
                <div className={styles.accountRow}>
                  <dt>{i18n.language === 'vi' ? 'Tham gia' : 'Member since'}</dt>
                  <dd>{memberSince}</dd>
                </div>
              )}
              <div className={styles.accountRow}>
                <dt>{i18n.language === 'vi' ? 'Xác thực' : 'Verification'}</dt>
                <dd>{profile.isVerified ? t('profile.verified') : i18n.language === 'vi' ? 'Chưa xác thực' : 'Unverified'}</dd>
              </div>
              <div className={styles.accountRow}>
                <dt>{i18n.language === 'vi' ? 'Gói' : 'Plan'}</dt>
                <dd>{profile.isPremium ? t('profile.premium') : t('profile.notPremium')}</dd>
              </div>
            </dl>
          </aside>
        )}
      </div>

      {/* Edit profile modal */}
      <Modal
        isOpen={showEditModal}
        onClose={() => setShowEditModal(false)}
        title={t('profile.editTitle')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setShowEditModal(false)}>
              {t('profile.cancel')}
            </Button>
            <Button onClick={handleSaveProfile} disabled={isUpdating}>
              {isUpdating && <span className={styles.spinner} aria-hidden="true" />}
              {isUpdating ? 'Saving…' : t('profile.saveChanges')}
            </Button>
          </>
        }
      >
        <div className={styles.editForm}>
          <div className={styles.formGroup}>
            <label htmlFor="edit-name">{t('profile.displayName')}</label>
            <input
              id="edit-name"
              type="text"
              value={editingProfile.name}
              onChange={(e) => setEditingProfile({ ...editingProfile, name: e.target.value })}
              placeholder={t('profile.namePlaceholder')}
              autoComplete="name"
            />
          </div>
          <div className={styles.formGroup}>
            <label htmlFor="edit-bio">{t('profile.bio')}</label>
            <textarea
              id="edit-bio"
              value={editingProfile.bio}
              onChange={(e) => setEditingProfile({ ...editingProfile, bio: e.target.value })}
              placeholder={t('profile.bioPlaceholder')}
              rows={3}
            />
          </div>
          <div className={styles.formGroup}>
            <label htmlFor="edit-avatar">{t('profile.avatar')}</label>
            <div className={styles.avatarUpload}>
              <div className={styles.avatarPreview}>
                {editingProfile.avatar ? (
                  <img src={URL.createObjectURL(editingProfile.avatar)} alt="Preview" />
                ) : profile.avatarUrl ? (
                  <img src={profile.avatarUrl} alt="Current" />
                ) : (
                  <Icon name="User" size={32} />
                )}
              </div>
              <input
                id="edit-avatar"
                type="file"
                accept="image/*"
                className={styles.fileInput}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) setEditingProfile({ ...editingProfile, avatar: file });
                }}
              />
            </div>
          </div>
        </div>
      </Modal>

      {/* Logout modal */}
      <Modal
        isOpen={showLogoutModal}
        onClose={() => setShowLogoutModal(false)}
        title={t('profile.logoutTitle')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setShowLogoutModal(false)}>
              {t('profile.cancel')}
            </Button>
            <Button variant="danger" onClick={handleLogout}>
              {t('profile.logoutTitle')}
            </Button>
          </>
        }
      >
        <p>{t('profile.logoutConfirm')}</p>
      </Modal>
    </div>
  );
};

export default ProfilePage;
