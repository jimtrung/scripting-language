import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useSelector, useDispatch } from 'react-redux';
import { authApi } from '../../api/auth.api';
import { artistApi } from '../../api/artist.api';
import { getCoverUrl } from '../../utils/urlUtil';
import { Icon } from '../../components/Icons/Icons';
import PlaylistCard from '../../components/Shared/PlaylistCard';
import Button from '../../components/Shared/Button';
import Modal from '../../components/Shared/Modal';
import Alert from '../../components/common/Alert';
import CachedImage from '../../components/Shared/CachedImage';
import { fallbackArtwork } from '../../utils/artwork';
import styles from './ProfilePage.module.css';
import { useAuth } from '../../hooks/useAuth';
import { normalizeProfile } from '../../utils/profile';
import type { RootState } from '../../store/store';
import { createUserPlaylist } from '../../store/uiSlice';
import type { Playlist } from '../../types';

const ProfilePage = () => {
  const { t, i18n } = useTranslation();
  const { username } = useParams<{ username: string }>();
  const { getProfile, profile: authProfile, user, logout } = useAuth();
  const localPlaylists = useSelector((state: RootState) => state.ui.userPlaylists);
  const dispatch = useDispatch();
  const navigate = useNavigate();

  const [displayedProfile, setDisplayedProfile] = useState<any>(null);
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [activeTab, setActiveTab] = useState<'playlists' | 'recent'>('playlists');
  const [isFollowing, setIsFollowing] = useState(false);
  const [isFollowPending, setIsFollowPending] = useState(false);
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
    const fetchProfile = async () => {
      setLoadingProfile(true);
      try {
        if (!username || username === 'me' || username === authProfile?.username) {
          setDisplayedProfile(authProfile);
        } else {
          const fetchedProfile = await authApi.getProfileByUsername(username);
          const normalized = normalizeProfile(fetchedProfile);
          if (normalized?.avatarUrl) {
            normalized.avatarUrl = getCoverUrl(normalized.avatarUrl) || normalized.avatarUrl;
          }
          setDisplayedProfile(normalized);
        }
      } catch (error) {
        console.error('Failed to fetch profile:', error);
        setDisplayedProfile(null);
      } finally {
        setLoadingProfile(false);
      }
    };

    fetchProfile();
  }, [username, authProfile]);

  const profile = displayedProfile;
  const isCurrentUser = !!(
    profile &&
    authProfile &&
    ((authProfile.userId && profile.userId && authProfile.userId === profile.userId) ||
      (authProfile.userId && profile.id && authProfile.userId === profile.id) ||
      (authProfile.username && profile.username && authProfile.username === profile.username))
  );

  const followTargetId =
    profile?.role === 'artist'
      ? profile?.artistId || profile?.id || profile?.userId
      : profile?.userId || profile?.id;

  useEffect(() => {
    if (profile && !isCurrentUser && followTargetId) {
      artistApi
        .checkFollowStatus(followTargetId)
        .then((status) => setIsFollowing(status))
        .catch((err) => console.error('Could not check follow status', err));
    }
  }, [profile, isCurrentUser, followTargetId]);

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
        await artistApi.unfollowArtist(followTargetId);
        setIsFollowing(false);
        setDisplayedProfile((prev: any) => ({
          ...prev,
          followers: Math.max((prev?.followers || 0) - 1, 0),
        }));
      } else {
        await artistApi.followArtist(followTargetId);
        setIsFollowing(true);
        setDisplayedProfile((prev: any) => ({
          ...prev,
          followers: (prev?.followers || 0) + 1,
        }));
      }
    } catch (err) {
      console.error('Failed to toggle follow status', err);
      setActionError('Failed to update follow status. Please try again.');
    } finally {
      setIsFollowPending(false);
    }
  };

  const handleMessage = () => {
    navigate('/messages', {
      state: {
        userId: targetId,
        name: profile.name || profile.username,
        avatarUrl: profile.avatarUrl,
      },
    });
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
      if (editingProfile.bio) formData.append('bio', editingProfile.bio);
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

  // Local (client-side) playlists the user has created in this browser
  const userPlaylists: Playlist[] = localPlaylists.map((local) => ({
    id: local.id,
    name: local.name,
    description: '',
    cover: '',
    owner: profile.name || profile.username,
    ownerId: targetId ?? 'local',
    trackIds: local.trackIds,
    followers: 0,
  }));

  const recentlyPlayed: never[] = [];

  const tabs = [
    { id: 'playlists' as const, label: t('common.playlists'), count: userPlaylists.length },
    { id: 'recent' as const, label: i18n.language === 'vi' ? 'Gần đây' : 'Recent', count: recentlyPlayed.length },
  ];

  const memberSince = profile.createdAt
    ? new Intl.DateTimeFormat(i18n.language || 'en', { month: 'long', year: 'numeric' }).format(
        new Date(profile.createdAt),
      )
    : null;

  const roleLabel = profile.role ?? 'listener';
  const email: string | undefined = isCurrentUser ? user?.email : undefined;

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
            <div className={styles.stat}>
              <dt className="visually-hidden">{t('common.playlists')}</dt>
              <dd className={styles.statValue}>{userPlaylists.length}</dd>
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
                <Button
                  variant={isFollowing ? 'outline' : 'primary'}
                  onClick={handleFollow}
                  disabled={isFollowPending}
                  aria-pressed={isFollowing}
                >
                  {isFollowing ? t('profile.unfollow') : t('profile.follow')}
                </Button>
                <Button variant="outline" onClick={handleMessage}>
                  <Icon name="Message" size={18} />
                  {t('profile.message')}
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

      <div className={styles.bodyGrid}>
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
            {activeTab === 'playlists' && (
              <div
                id="profile-panel-playlists"
                role="tabpanel"
                aria-labelledby="profile-tab-playlists"
              >
                {userPlaylists.length > 0 ? (
                  <div className={styles.playlistGrid}>
                    {userPlaylists.map((playlist) => (
                      <PlaylistCard key={playlist.id} playlist={playlist} />
                    ))}
                  </div>
                ) : (
                  <div className={styles.empty}>
                    <Icon name="Playlist" size={48} />
                    <p>{t('profile.noPlaylists')}</p>
                    {isCurrentUser && (
                      <Button variant="primary" onClick={() => dispatch(createUserPlaylist({ name: 'My Playlist' }))}>
                        <Icon name="Plus" size={18} />
                        {i18n.language === 'vi' ? 'Tạo danh sách phát' : 'Create a playlist'}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'recent' && (
              <div
                id="profile-panel-recent"
                role="tabpanel"
                aria-labelledby="profile-tab-recent"
              >
                <div className={styles.empty}>
                  <Icon name="Clock" size={48} />
                  <p>{t('profile.noRecent')}</p>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Account panel — current user only */}
        {isCurrentUser && (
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
