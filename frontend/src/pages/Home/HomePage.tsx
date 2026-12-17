import { useDispatch } from 'react-redux';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { setCurrentTrack, setQueue, setIsPlaying } from '../../store/playerSlice';
import { openPremiumGate, setActiveSearchFilter } from '../../store/uiSlice';
import { Icon } from '../../components/Icons/Icons';
import PlaylistCard from '../../components/Shared/PlaylistCard';
import TrackRow from '../../components/Shared/TrackRow';
import CachedImage from '../../components/Shared/CachedImage';
import type { Track, UserProfile } from '../../types';
import styles from './HomePage.module.css';
import { useAuth } from '../../hooks/useAuth';
import { DEFAULT_PLAYLIST_COVER, getCoverUrl } from '../../utils/urlUtil';
import { fallbackArtwork } from '../../utils/artwork';
import { formatDuration } from '../../utils/format';
import { useCatalogue, type PlaylistWithTracks } from '../../hooks/useCatalogue';

const HomePage = () => {
  const { t, i18n } = useTranslation();
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { isAuthenticated, profile } = useAuth();

  // Real API data always wins; the local catalogue keeps the page complete when
  // the database is empty or the API is unreachable.
  const { playlists, tracks: catalogueTracks, artists: catalogueArtists } = useCatalogue();

  const featured = playlists[0];
  const quickTiles = playlists.slice(0, 4);
  const madeForYou = playlists.slice(0, 4);
  const onRotation = catalogueTracks.slice(0, 3);
  const premiumTracks = catalogueTracks
    .filter((tr) => Boolean(tr.isPremiumOnly || (tr as any).is_premium_only))
    .slice(0, 8);
  const topTracks = catalogueTracks.slice(0, 5);
  const artistsInRoom = catalogueArtists.slice(0, 5);
  const isVi = (i18n.language || 'vi').startsWith('vi');
  const isUserPremium = Boolean(profile?.isPremium || (profile as any)?.is_premium);

  const getGreeting = (): string => {
    const hour = new Date().getHours();
    if (hour < 12) return t('home.greetingMorning');
    if (hour < 18) return t('home.greetingAfternoon');
    return t('home.greetingEvening');
  };

  const dateLabel = new Intl.DateTimeFormat(i18n.language || 'en', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date());

  const playAlbum = (tracks: Track[], startIndex = 0, playlistId: string | null = null) => {
    if (tracks.length === 0) return;
    const first = tracks[startIndex] || tracks[0];
    if (first && Boolean(first.isPremiumOnly || (first as any).is_premium_only) && !isUserPremium) {
      dispatch(openPremiumGate(first));
      return;
    }
    dispatch(setQueue({ tracks, startIndex, playlistId }));
  };

  const playTrack = (track: Track) => {
    const isTrackPremium = Boolean(track.isPremiumOnly || (track as any).is_premium_only);
    if (isTrackPremium && !isUserPremium) {
      dispatch(openPremiumGate(track));
      return;
    }
    dispatch(setCurrentTrack(track));
    dispatch(setIsPlaying(true));
  };

  const playPlaylist = (playlist: PlaylistWithTracks) => {
    playAlbum(playlist.tracksData ?? [], 0, playlist.id);
  };

  const openFilteredSearch = (filter: string) => {
    dispatch(setActiveSearchFilter(filter));
    navigate('/search');
  };

  const getArtistAvatar = (artist: UserProfile): string => {
    const avatar = artist.avatar;
    if (!avatar || avatar.startsWith('var(')) return DEFAULT_PLAYLIST_COVER;
    if (avatar.startsWith('http')) return avatar;
    if (avatar.length === 1 && !avatar.includes('/')) return avatar;
    return getCoverUrl(avatar) ?? DEFAULT_PLAYLIST_COVER;
  };

  const renderArtistAvatar = (artist: UserProfile) => {
    const avatar = artist.avatar;
    if (avatar && avatar.startsWith('var(')) {
      return <Icon name="User" size={20} />;
    }
    if (avatar && !avatar.startsWith('http') && avatar.length === 1 && !avatar.includes('/')) {
      return <span className={styles.artistInitial}>{avatar.toUpperCase()}</span>;
    }
    return (
      <CachedImage
        src={getArtistAvatar(artist)}
        alt={artist.name}
        fallbackIcon="User"
        iconSize={20}
        width={48}
        height={48}
        sizes="48px"
      />
    );
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerCopy}>
          <p className={styles.date}>{dateLabel}</p>
          <h1 className={styles.pageTitle}>
            {getGreeting()}.
            <span className={styles.pageQuestion}>{t('home.rotationQuestion')}</span>
          </h1>
        </div>

        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.iconButton}
            onClick={() => navigate('/search')}
            title={t('common.search')}
            aria-label={t('common.search')}
          >
            <Icon name="Search" size={20} />
          </button>
          <button
            type="button"
            className={styles.iconButton}
            onClick={() => navigate('/settings')}
            title={t('common.settings')}
            aria-label={t('common.settings')}
          >
            <Icon name="Settings" size={20} />
          </button>
          {isAuthenticated ? (
            <button
              type="button"
              className={styles.profileButton}
              onClick={() => {
                if (!profile) return;
                navigate('/profile/' + profile.username);
              }}
              title={t('common.profile')}
              aria-label={t('common.profile')}
            >
              {profile?.avatarUrl ? (
                <CachedImage
                  src={profile.avatarUrl}
                  className={styles.avatar}
                  alt=""
                  fallbackIcon="User"
                  iconSize={18}
                  width={36}
                  height={36}
                  sizes="36px"
                  priority
                />
              ) : (
                <Icon name="User" size={20} />
              )}
            </button>
          ) : (
            <button
              type="button"
              className={styles.profileButton}
              onClick={() => navigate('/signin')}
              title={t('auth.signin')}
              aria-label={t('auth.signin')}
            >
              <Icon name="User" size={20} />
            </button>
          )}
        </div>
      </header>

      {/* 01 — Featured record + listening queue */}
      <section className={styles.hero} aria-label={t('home.editorsPick')}>
        <article className={styles.featured}>
          {featured && (
            <>
              <div className={styles.featuredCover} aria-hidden="true">
                <CachedImage
                  src={featured.cover ? getCoverUrl(featured.cover) : DEFAULT_PLAYLIST_COVER}
                  fallbackSrc={fallbackArtwork(featured.id)}
                  alt=""
                  fallbackIcon="Playlist"
                  iconSize={56}
                  width={600}
                  height={600}
                  sizes="(max-width: 900px) 100vw, 600px"
                  priority
                />
              </div>
              <div className={styles.featuredScrim} aria-hidden="true" />

              <div className={styles.featuredBody}>
                <p className={`${styles.overline} ${styles.featuredOverline}`}>
                  01 / {t('home.editorsPick')}
                </p>
                <p className={styles.featuredType}>
                  {t('common.playlists')} · {featured.tracksData?.length ?? 0} {t('home.tracks')}
                </p>
                <h2 className={styles.featuredTitle}>{featured.name}</h2>
                <p className={styles.featuredDescription}>{featured.description}</p>
                <p className={styles.featuredCurator}>
                  {t('home.curatedBy', { name: featured.owner })}
                </p>

                <div className={styles.featuredActions}>
                  <button
                    type="button"
                    className={styles.primaryAction}
                    onClick={() => playPlaylist(featured)}
                  >
                    <Icon name="Play" size={18} />
                    <span>{t('common.play')}</span>
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryAction}
                    onClick={() => navigate(`/playlist/${featured.id}`)}
                  >
                    <Icon name="Queue" size={18} />
                    <span>{t('home.viewTracklist')}</span>
                  </button>
                </div>
              </div>
            </>
          )}
        </article>

        <aside className={styles.rotation} aria-labelledby="rotation-heading">
          <div className={styles.rotationHeader}>
            <p className={styles.overline}>{t('home.onRotation')}</p>
            <h2 id="rotation-heading" className={styles.panelTitle}>
              {t('home.rotationQuestion')}
            </h2>
          </div>

          <ol className={styles.rotationList}>
            {onRotation.map((track, index) => (
              <li key={track.id}>
                <button
                  type="button"
                  className={styles.rotationRow}
                  onClick={() => playTrack(track)}
                  aria-label={`${t('common.play')} ${track.title}`}
                >
                  <span className={styles.rotationIndex} aria-hidden="true">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <span className={styles.rotationCover}>
                    <CachedImage
                      src={track.coverUrl ? getCoverUrl(track.coverUrl) : undefined}
                      fallbackSrc={fallbackArtwork(track.id)}
                      alt=""
                      fallbackIcon="Music"
                      iconSize={16}
                      width={48}
                      height={48}
                      sizes="48px"
                    />
                  </span>
                  <span className={styles.rotationInfo}>
                    <span className={styles.rotationTitleRow}>
                      <span className={styles.rotationTitle}>{track.title}</span>
                      {Boolean(track.isPremiumOnly || (track as any).is_premium_only) && (
                        <span className={styles.premiumPill}>
                          <Icon name="Lock" size={9} />
                          <span>PREMIUM</span>
                        </span>
                      )}
                    </span>
                    <span className={styles.rotationArtist}>
                      {track.artistName || t('common.artists')}
                    </span>
                  </span>
                  <span className={styles.rotationDuration}>
                    {formatDuration(track.duration || 0)}
                  </span>
                  <span className={styles.rotationPlay} aria-hidden="true">
                    <Icon name="Play" size={16} />
                  </span>
                </button>
              </li>
            ))}
          </ol>

          {featured && (
            <button
              type="button"
              className={styles.queueLink}
              onClick={() => navigate(`/playlist/${featured.id}`)}
            >
              <span>{t('home.openQueue')}</span>
              <Icon name="ArrowUpRight" size={18} />
            </button>
          )}
        </aside>
      </section>

      {/* 02 — Quick tiles */}
      <section className={styles.section} aria-labelledby="quick-heading">
        <div className={styles.sectionHeader}>
          <div className={styles.sectionHeading}>
            <span className={styles.sectionIndex} aria-hidden="true">
              02 /
            </span>
            <h2 id="quick-heading" className={styles.sectionTitle}>
              {t('home.pickUpThread')}
            </h2>
          </div>
          <button
            type="button"
            className={styles.showAll}
            onClick={() => openFilteredSearch('playlists')}
          >
            {t('common.showAll')}
            <Icon name="ArrowUpRight" size={14} />
          </button>
        </div>

        <div className={styles.quickGrid}>
          {quickTiles.map((playlist) => (
            <article key={playlist.id} className={styles.quickTile}>
              <button
                type="button"
                className={styles.quickPlay}
                onClick={() => playPlaylist(playlist)}
                aria-label={t('home.playPlaylist', { name: playlist.name })}
              >
                <Icon name="Play" size={16} />
              </button>
              <Link
                to={`/playlist/${playlist.id}`}
                className={styles.quickOpen}
                aria-label={t('home.openPlaylist', { name: playlist.name })}
              >
                <div className={styles.quickCover}>
                  <CachedImage
                    src={playlist.cover ? getCoverUrl(playlist.cover) : DEFAULT_PLAYLIST_COVER}
                    fallbackSrc={fallbackArtwork(playlist.id)}
                    alt=""
                    fallbackIcon="Playlist"
                    iconSize={18}
                    width={64}
                    height={64}
                    sizes="64px"
                  />
                </div>
                <div className={styles.quickInfo}>
                  <span className={styles.quickTitle}>{playlist.name}</span>
                  <span className={styles.quickMeta}>
                    {t('common.playlists')} · {playlist.tracksData?.length ?? 0}{' '}
                    {t('home.tracks')}
                  </span>
                </div>
              </Link>
            </article>
          ))}
        </div>
      </section>

      {/* Premium Exclusives */}
      <section className={`${styles.section} ${styles.premiumSection}`} aria-labelledby="premium-tracks-heading">
        <div className={styles.sectionHeader}>
          <div className={styles.sectionHeading}>
            <span className={`${styles.sectionIndex} ${styles.premiumIndex}`} aria-hidden="true">
              ★
            </span>
            <h2 id="premium-tracks-heading" className={styles.sectionTitle}>
              {isVi ? 'Nhạc Premium độc quyền' : 'Premium Exclusives'}
            </h2>
            <span className={styles.premiumPill}>
              <Icon name="Lock" size={10} />
              <span>PREMIUM</span>
            </span>
          </div>
          <Link to="/premium" className={styles.showAll}>
            {isUserPremium
              ? isVi
                ? 'Gói Premium của tôi'
                : 'My Premium'
              : isVi
                ? 'Nâng cấp Premium'
                : 'Upgrade to Premium'}
            <Icon name="ArrowUpRight" size={14} />
          </Link>
        </div>

        {premiumTracks.length > 0 ? (
          <div className={styles.premiumGrid}>
            {premiumTracks.map((track) => (
              <article key={track.id} className={styles.premiumCard}>
                <button
                  type="button"
                  className={styles.premiumCardBtn}
                  onClick={() => playTrack(track)}
                  aria-label={`${t('common.play')} ${track.title}`}
                >
                  <div className={styles.premiumCoverWrap}>
                    <CachedImage
                      src={track.coverUrl ? getCoverUrl(track.coverUrl) : undefined}
                      fallbackSrc={fallbackArtwork(track.id)}
                      alt={track.title}
                      fallbackIcon="Music"
                      iconSize={28}
                      width={240}
                      height={240}
                      sizes="(max-width: 768px) 50vw, 220px"
                    />
                    <span className={styles.premiumCornerBadge}>
                      <Icon name="Lock" size={10} />
                      <span>PREMIUM</span>
                    </span>
                    <span className={styles.premiumPlayChip} aria-hidden="true">
                      <Icon name="Play" size={16} />
                    </span>
                  </div>
                  <div className={styles.premiumCardMeta}>
                    <span className={styles.premiumCardTitle}>{track.title}</span>
                    <span className={styles.premiumCardArtist}>
                      {track.artistName || t('common.artists')} · {formatDuration(track.duration || 0)}
                    </span>
                  </div>
                </button>
              </article>
            ))}
          </div>
        ) : (
          <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-muted)' }}>
            {isVi
              ? 'Chưa có bài hát Premium độc quyền nào. Các bài hát Premium mới phát hành sẽ xuất hiện tại đây.'
              : 'No Premium exclusive tracks yet. Newly released Premium tracks will appear here.'}
          </p>
        )}
      </section>

      {/* 03 — Playlist cards */}
      <section className={styles.section} aria-labelledby="made-heading">
        <div className={styles.sectionHeader}>
          <div className={styles.sectionHeading}>
            <span className={styles.sectionIndex} aria-hidden="true">
              03 /
            </span>
            <h2 id="made-heading" className={styles.sectionTitle}>
              {t('home.madeForYou')}
            </h2>
          </div>
          <button
            type="button"
            className={styles.showAll}
            onClick={() => openFilteredSearch('playlists')}
          >
            {t('common.showAll')}
            <Icon name="ArrowUpRight" size={14} />
          </button>
        </div>

        <div className={styles.playlistGrid}>
          {madeForYou.map((playlist) => (
            <PlaylistCard key={playlist.id} playlist={playlist} />
          ))}
        </div>
      </section>

      {/* 04 / 05 — Tracks and artists */}
      <div className={styles.lowerGrid}>
        <section className={styles.section} aria-labelledby="tracks-heading">
          <div className={styles.sectionHeader}>
            <div className={styles.sectionHeading}>
              <span className={styles.sectionIndex} aria-hidden="true">
                04 /
              </span>
              <h2 id="tracks-heading" className={styles.sectionTitle}>
                {t('home.topTracks')}
              </h2>
            </div>
            <button
              type="button"
              className={styles.showAll}
              onClick={() => openFilteredSearch('tracks')}
            >
              {t('common.showAll')}
              <Icon name="ArrowUpRight" size={14} />
            </button>
          </div>

          <div className={styles.trackPanel}>
            <div className={styles.trackHeader} aria-hidden="true">
              <span>#</span>
              <span>{t('home.tracks')}</span>
              <span>
                <Icon name="Clock" size={14} />
              </span>
            </div>
            {topTracks.map((track, index) => (
              <TrackRow key={track.id} track={track} index={index + 1} />
            ))}
          </div>
        </section>

        <section className={styles.section} aria-labelledby="artists-heading">
          <div className={styles.sectionHeader}>
            <div className={styles.sectionHeading}>
              <span className={styles.sectionIndex} aria-hidden="true">
                05 /
              </span>
              <h2 id="artists-heading" className={styles.sectionTitle}>
                {t('home.inTheRoom')}
              </h2>
            </div>
            <button
              type="button"
              className={styles.showAll}
              onClick={() => openFilteredSearch('artists')}
            >
              {t('common.showAll')}
              <Icon name="ArrowUpRight" size={14} />
            </button>
          </div>

          <div className={styles.artistPanel}>
            {artistsInRoom.map((artist) => (
              <button
                key={artist.id}
                type="button"
                className={styles.artistRow}
                onClick={() => navigate(`/profile/${artist.username}`)}
              >
                <span className={styles.artistAvatar}>{renderArtistAvatar(artist)}</span>
                <span className={styles.artistInfo}>
                  <span className={styles.artistName}>{artist.name}</span>
                  <span className={styles.artistMeta}>{t('home.artistMeta')}</span>
                </span>
                <Icon name="ArrowUpRight" size={16} />
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};

export default HomePage;
