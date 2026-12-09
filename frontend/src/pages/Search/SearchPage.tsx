import { useState, useMemo, useRef, useEffect } from 'react';
import { useSelector, useDispatch } from 'react-redux';
import { useNavigate, Link } from 'react-router-dom';
import type { RootState } from '../../store/store';
import { setSearchQuery, setActiveSearchFilter } from '../../store/uiSlice';
import {
  setCurrentTrack as setPlayerTrack,
  setIsPlaying as setPlayerPlaying,
} from '../../store/playerSlice';
import { Icon } from '../../components/Icons/Icons';
import type { Track, UserProfile } from '../../types';
import TrackRow from '../../components/Shared/TrackRow';
import PlaylistCard from '../../components/Shared/PlaylistCard';
import CachedImage from '../../components/Shared/CachedImage';
import SkeletonRow from './SearchSkeletons';
import styles from './SearchPage.module.css';
import { useTranslation } from 'react-i18next';
import { useCatalogue, type PlaylistWithTracks } from '../../hooks/useCatalogue';
import { useDebounce } from '../../hooks/useDebounce';
import { trackApi } from '../../api/track.api';
import { getCoverUrl, DEFAULT_PLAYLIST_COVER } from '../../utils/urlUtil';
import { fallbackArtwork } from '../../utils/artwork';

const RECENT_SEARCHES_KEY = 'resonance.recentSearches';
const MAX_RECENT_SEARCHES = 6;

interface Filter {
  id: string;
  labelKey: string;
}

const filters: Filter[] = [
  { id: 'all', labelKey: 'common.all' },
  { id: 'tracks', labelKey: 'common.songs' },
  { id: 'playlists', labelKey: 'common.playlists' },
  { id: 'artists', labelKey: 'common.artists' },
];

type TopResult =
  | (UserProfile & { type: 'profile' })
  | (Track & { type: 'track' })
  | (PlaylistWithTracks & { type: 'playlist' });

const readRecentSearches = (): string[] => {
  try {
    const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item) => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
};

const SearchPage = () => {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const navigate = useNavigate();

  const { playlists, artists, hasLoaded } = useCatalogue();

  const searchQuery = useSelector((state: RootState) => state.ui.searchQuery);
  const activeFilter = useSelector((state: RootState) => state.ui.activeSearchFilter);
  const [localQuery, setLocalQuery] = useState(searchQuery);
  const [recentSearches, setRecentSearches] = useState<string[]>(readRecentSearches);
  const [apiTracks, setApiTracks] = useState<Track[]>([]);
  const [apiArtists, setApiArtists] = useState<UserProfile[]>([]);
  const [searching, setSearching] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const debouncedQuery = useDebounce(localQuery.trim(), 250);
  const normalizedQuery = localQuery.trim().toLowerCase();
  const hasQuery = normalizedQuery.length > 0;

  // Query real backend GET /search?q=... for tracks & artists (no mock results)
  useEffect(() => {
    if (!debouncedQuery) {
      setApiTracks([]);
      setApiArtists([]);
      setSearching(false);
      return;
    }

    let active = true;
    setSearching(true);
    trackApi
      .search(debouncedQuery)
      .then((res) => {
        if (!active) return;
        setApiTracks((Array.isArray(res?.tracks) ? res.tracks : []) as unknown as Track[]);
        const mappedArtists: UserProfile[] = (Array.isArray(res?.artists) ? res.artists : []).map(
          (artist: any) => ({
            id: artist.id,
            username:
              artist.username ||
              String(artist.name || 'artist')
                .toLowerCase()
                .replace(/[^a-z0-9]/g, ''),
            name: artist.name,
            avatar: artist.avatarUrl || artist.avatar_url || '',
            role: 'artist' as const,
          }),
        );
        setApiArtists(mappedArtists);
      })
      .catch((err) => {
        console.error('Search API failed:', err);
        if (active) {
          setApiTracks([]);
          setApiArtists([]);
        }
      })
      .finally(() => {
        if (active) setSearching(false);
      });

    return () => {
      active = false;
    };
  }, [debouncedQuery]);

  const results = useMemo(
    () => ({
      tracks: hasQuery ? apiTracks : [],
      playlists: hasQuery
        ? playlists.filter((playlist) =>
            playlist.name.toLowerCase().includes(normalizedQuery),
          )
        : [],
      users: hasQuery ? apiArtists : [],
    }),
    [apiTracks, apiArtists, playlists, hasQuery, normalizedQuery],
  );

  const topResult = useMemo<TopResult | null>(() => {
    if (!hasQuery) return null;
    const query = normalizedQuery;

    const exactUser = results.users.find(
      (user) =>
        user.name.toLowerCase() === query ||
        user.username.toLowerCase() === query ||
        user.username.toLowerCase() === `@${query}`,
    );
    if (exactUser) return { ...exactUser, type: 'profile' };

    const exactTrack = results.tracks.find(
      (track) => track.title.toLowerCase() === query,
    );
    if (exactTrack) return { ...exactTrack, type: 'track' };

    const exactPlaylist = results.playlists.find(
      (playlist) => playlist.name.toLowerCase() === query,
    );
    if (exactPlaylist) return { ...exactPlaylist, type: 'playlist' };

    const startsWithUser = results.users.find((user) =>
      user.name.toLowerCase().startsWith(query),
    );
    if (startsWithUser) return { ...startsWithUser, type: 'profile' };

    const startsWithTrack = results.tracks.find((track) =>
      track.title.toLowerCase().startsWith(query),
    );
    if (startsWithTrack) return { ...startsWithTrack, type: 'track' };

    if (results.users.length > 0) return { ...results.users[0], type: 'profile' };
    if (results.tracks.length > 0) return { ...results.tracks[0], type: 'track' };
    if (results.playlists.length > 0) return { ...results.playlists[0], type: 'playlist' };

    return null;
  }, [results, hasQuery, normalizedQuery]);

  const hasResults =
    results.tracks.length > 0 ||
    results.playlists.length > 0 ||
    results.users.length > 0;

  const persistRecentSearch = (term: string) => {
    const trimmed = term.trim();
    if (!trimmed) return;
    const next = [
      trimmed,
      ...readRecentSearches().filter(
        (item) => item.toLowerCase() !== trimmed.toLowerCase(),
      ),
    ].slice(0, MAX_RECENT_SEARCHES);
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
    setRecentSearches(next);
  };

  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setLocalQuery(e.target.value);
    dispatch(setSearchQuery(e.target.value));
  };

  const handleClear = () => {
    setLocalQuery('');
    dispatch(setSearchQuery(''));
    inputRef.current?.focus();
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    persistRecentSearch(localQuery);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape' && localQuery) {
      e.preventDefault();
      handleClear();
    }
  };

  const handleFilterClick = (filterId: string) => {
    dispatch(setActiveSearchFilter(filterId));
  };

  const handleRecentClick = (term: string) => {
    setLocalQuery(term);
    dispatch(setSearchQuery(term));
    inputRef.current?.focus();
  };

  const handleRemoveRecent = (term: string) => {
    const next = readRecentSearches().filter((item) => item !== term);
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
    setRecentSearches(next);
  };

  const handleClearRecent = () => {
    setRecentSearches([]);
    localStorage.removeItem(RECENT_SEARCHES_KEY);
  };

  const handleTopResultClick = () => {
    if (!topResult) return;
    persistRecentSearch(localQuery);

    if (topResult.type === 'track') {
      dispatch(setPlayerTrack(topResult));
      dispatch(setPlayerPlaying(true));
    } else if (topResult.type === 'profile') {
      navigate(`/profile/${topResult.username}`);
    } else {
      navigate(`/playlist/${topResult.id}`);
    }
  };

  const renderArtistAvatar = (artist: UserProfile) => {
    if (artist.avatar) {
      return (
        <CachedImage
          src={getCoverUrl(artist.avatar)}
          fallbackSrc={fallbackArtwork(artist.id)}
          alt=""
          fallbackIcon="User"
          iconSize={28}
        />
      );
    }
    return (
      <span className={styles.avatarInitial}>{artist.name.charAt(0).toUpperCase()}</span>
    );
  };

  const renderArtistCard = (artist: UserProfile) => (
    <Link
      key={artist.id}
      to={`/profile/${artist.username}`}
      className={styles.artistCard}
      onClick={() => persistRecentSearch(localQuery)}
    >
      <span className={styles.artistAvatar}>{renderArtistAvatar(artist)}</span>
      <span className={styles.artistName}>{artist.name}</span>
      <span className={styles.artistUsername}>@{artist.username}</span>
    </Link>
  );

  const renderTopResult = () => {
    if (!topResult) return null;

    const imageSrc =
      topResult.type === 'profile'
        ? getCoverUrl(topResult.avatar) ?? DEFAULT_PLAYLIST_COVER
        : topResult.type === 'track'
          ? topResult.coverUrl
            ? getCoverUrl(topResult.coverUrl)
            : fallbackArtwork(topResult.id)
          : topResult.cover
            ? getCoverUrl(topResult.cover)
            : fallbackArtwork(topResult.id);

    const title = topResult.type === 'track' ? topResult.title : topResult.name;
    const meta =
      topResult.type === 'track'
        ? topResult.artistName
        : topResult.type === 'profile'
          ? `@${topResult.username}`
          : undefined;

    return (
      <button
        type="button"
        className={styles.topResultCard}
        onClick={handleTopResultClick}
        aria-label={topResult.type === 'track' ? `${t('common.play')} ${title}` : title}
      >
        <span className={styles.topResultArtwork}>
          <CachedImage
            src={imageSrc}
            fallbackSrc={fallbackArtwork(topResult.id)}
            alt=""
            fallbackIcon={topResult.type === 'profile' ? 'User' : 'Playlist'}
            iconSize={40}
          />
        </span>

        <span className={styles.topResultBody}>
          <span className={styles.topResultTitle}>{title}</span>
          <span className={styles.topResultMeta}>
            <span className={styles.topResultType}>
              {topResult.type === 'profile'
                ? t('common.profiles')
                : topResult.type === 'track'
                  ? t('common.songs')
                  : t('common.playlists')}
            </span>
            {meta && <span className={styles.topResultArtist}>{meta}</span>}
          </span>
        </span>

        <span className={styles.topResultAction} aria-hidden="true">
          <Icon name={topResult.type === 'track' ? 'Play' : 'ArrowUpRight'} size={22} />
        </span>
      </button>
    );
  };

  return (
    <div className={styles.page}>
      {/* Search header */}
      <header className={styles.searchHeader}>
        <div>
          <p className={styles.overline}>{t('search.overline')}</p>
          <h1 className={styles.pageTitle}>{t('search.title')}</h1>
        </div>

        <form className={styles.searchInput} role="search" onSubmit={handleSubmit}>
          <span className={styles.searchIcon} aria-hidden="true">
            <Icon name="Search" size={22} />
          </span>
          <label htmlFor="search-music" className="visually-hidden">
            {t('search.placeholder')}
          </label>
          <input
            ref={inputRef}
            id="search-music"
            type="text"
            className={styles.input}
            placeholder={t('search.placeholder')}
            value={localQuery}
            onChange={handleSearchChange}
            onKeyDown={handleKeyDown}
            autoFocus
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="search"
          />
          {localQuery && (
            <button
              type="button"
              className={styles.clearBtn}
              onClick={handleClear}
              aria-label={t('common.clear')}
            >
              <Icon name="Close" size={20} />
            </button>
          )}
        </form>

        <div className={styles.filters} role="group" aria-label={t('common.search')}>
          {filters.map((filter) => (
            <button
              key={filter.id}
              type="button"
              className={`${styles.filterBtn} ${activeFilter === filter.id ? styles.active : ''}`}
              onClick={() => handleFilterClick(filter.id)}
              aria-pressed={activeFilter === filter.id}
            >
              {t(filter.labelKey)}
            </button>
          ))}
        </div>
      </header>

      {/* Browse state — no query yet */}
      {!hasQuery && (
        <>
          {recentSearches.length > 0 && (
            <section className={styles.section} aria-labelledby="recent-heading">
              <div className={styles.sectionHeader}>
                <h2 id="recent-heading" className={styles.sectionTitle}>
                  {t('search.recent')}
                </h2>
                <button type="button" className={styles.textAction} onClick={handleClearRecent}>
                  {t('search.clearRecent')}
                </button>
              </div>
              <ul className={styles.recentList}>
                {recentSearches.map((term) => (
                  <li key={term} className={styles.recentItem}>
                    <button
                      type="button"
                      className={styles.recentTerm}
                      onClick={() => handleRecentClick(term)}
                    >
                      <Icon name="Clock" size={16} />
                      <span>{term}</span>
                    </button>
                    <button
                      type="button"
                      className={styles.recentRemove}
                      onClick={() => handleRemoveRecent(term)}
                      aria-label={`${t('common.remove')} ${term}`}
                    >
                      <Icon name="Close" size={16} />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {artists.length > 0 && (
            <section className={styles.section} aria-labelledby="artists-heading">
              <div className={styles.sectionHeader}>
                <h2 id="artists-heading" className={styles.sectionTitle}>
                  {t('common.artists')}
                </h2>
              </div>
              <div className={styles.artistGrid}>
                {artists.slice(0, 8).map(renderArtistCard)}
              </div>
            </section>
          )}

          <section className={styles.section} aria-labelledby="browse-heading">
            <div className={styles.sectionHeader}>
              <h2 id="browse-heading" className={styles.sectionTitle}>
                {t('search.browse')}
              </h2>
            </div>
            <div className={styles.playlistGrid}>
              {playlists.map((playlist) => (
                <PlaylistCard key={playlist.id} playlist={playlist} />
              ))}
            </div>
          </section>
        </>
      )}

      {/* Results state */}
      {hasQuery && (
        <div className={styles.results}>
          {!hasLoaded || searching ? (
            <SkeletonRow count={5} label={t('search.loading')} />
          ) : hasResults ? (
            <div className={styles.resultsContainer}>
              {activeFilter === 'all' && (
                <>
                  <div className={styles.topResultsLayout}>
                    {topResult && (
                      <section
                        className={styles.topResultSection}
                        aria-labelledby="top-result-heading"
                      >
                        <h2 id="top-result-heading" className={styles.sectionTitle}>
                          {t('common.topResult')}
                        </h2>
                        {renderTopResult()}
                      </section>
                    )}

                    {results.tracks.length > 0 && (
                      <section aria-labelledby="top-songs-heading">
                        <div className={styles.sectionHeader}>
                          <h2 id="top-songs-heading" className={styles.sectionTitle}>
                            {t('common.songs')}
                          </h2>
                          {results.tracks.length > 5 && (
                            <button
                              type="button"
                              className={styles.textAction}
                              onClick={() => handleFilterClick('tracks')}
                            >
                              {t('common.showAll')}
                            </button>
                          )}
                        </div>
                        <div className={styles.trackList}>
                          {results.tracks.slice(0, 5).map((track, index) => (
                            <TrackRow key={track.id} track={track} index={index + 1} />
                          ))}
                        </div>
                      </section>
                    )}
                  </div>

                  {results.playlists.length > 0 && (
                    <section aria-labelledby="playlists-heading">
                      <div className={styles.sectionHeader}>
                        <h2 id="playlists-heading" className={styles.sectionTitle}>
                          {t('common.playlists')}
                        </h2>
                        {results.playlists.length > 4 && (
                          <button
                            type="button"
                            className={styles.textAction}
                            onClick={() => handleFilterClick('playlists')}
                          >
                            {t('common.showAll')}
                          </button>
                        )}
                      </div>
                      <div className={styles.playlistGrid}>
                        {results.playlists.slice(0, 4).map((playlist) => (
                          <PlaylistCard key={playlist.id} playlist={playlist} />
                        ))}
                      </div>
                    </section>
                  )}

                  {results.users.length > 0 && (
                    <section aria-labelledby="artists-results-heading">
                      <div className={styles.sectionHeader}>
                        <h2 id="artists-results-heading" className={styles.sectionTitle}>
                          {t('common.artists')}
                        </h2>
                        {results.users.length > 6 && (
                          <button
                            type="button"
                            className={styles.textAction}
                            onClick={() => handleFilterClick('artists')}
                          >
                            {t('common.showAll')}
                          </button>
                        )}
                      </div>
                      <div className={styles.artistGrid}>
                        {results.users.slice(0, 6).map(renderArtistCard)}
                      </div>
                    </section>
                  )}
                </>
              )}

              {activeFilter === 'tracks' && (
                <section aria-labelledby="all-tracks-heading">
                  <h2 id="all-tracks-heading" className={styles.sectionTitle}>
                    {t('common.songs')}
                  </h2>
                  <div className={styles.trackList}>
                    {results.tracks.map((track, index) => (
                      <TrackRow key={track.id} track={track} index={index + 1} />
                    ))}
                  </div>
                </section>
              )}

              {activeFilter === 'playlists' && (
                <section aria-labelledby="all-playlists-heading">
                  <h2 id="all-playlists-heading" className={styles.sectionTitle}>
                    {t('common.playlists')}
                  </h2>
                  <div className={styles.playlistGrid}>
                    {results.playlists.map((playlist) => (
                      <PlaylistCard key={playlist.id} playlist={playlist} />
                    ))}
                  </div>
                </section>
              )}

              {activeFilter === 'artists' && (
                <section aria-labelledby="all-artists-heading">
                  <h2 id="all-artists-heading" className={styles.sectionTitle}>
                    {t('common.artists')}
                  </h2>
                  <div className={styles.artistGrid}>
                    {results.users.map(renderArtistCard)}
                  </div>
                </section>
              )}
            </div>
          ) : (
            <div className={styles.noResults}>
              <div className={styles.noResultsIcon} aria-hidden="true">
                <Icon name="Search" size={44} />
              </div>
              <h2 className={styles.noResultsTitle}>
                {t('search.noResultsFor', { query: localQuery.trim() })}
              </h2>
              <p className={styles.noResultsHint}>{t('common.checkSpelling')}</p>
              <button type="button" className={styles.noResultsBtn} onClick={handleClear}>
                {t('common.clear')}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default SearchPage;
