import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { artistApi, type MyArtistApplicationResponse } from '@/api/artist.api';
import { useAuth } from '@/hooks/useAuth';
import { Icon } from '@/components/Icons/Icons';
import { getCoverUrl } from '@/utils/urlUtil';
import styles from './ArtistPages.module.css';

const GENRE_OPTIONS = [
  'Pop',
  'Electronic',
  'Hip-Hop',
  'Indie',
  'R&B / Soul',
  'Rock',
  'Lo-Fi',
  'Jazz',
  'Acoustic',
  'Classical',
  'Other',
];

const BecomeArtistPage: React.FC = () => {
  const { profile, getProfile } = useAuth();
  const navigate = useNavigate();

  const [statusData, setStatusData] = useState<MyArtistApplicationResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [stageName, setStageName] = useState('');
  const [genre, setGenre] = useState('Indie');
  const [bio, setBio] = useState('');
  const [portfolioUrl, setPortfolioUrl] = useState('');
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await artistApi.getMyApplication();
      setStatusData(data);

      // If approved on the backend, refresh local auth profile so role updates immediately
      if (data.isArtist && profile?.role !== 'artist' && profile?.role !== 'admin') {
        await getProfile(true).catch(() => {});
      }

      if (!stageName && data.latestApplication?.stageName) {
        setStageName(data.latestApplication.stageName);
      } else if (!stageName && profile?.name) {
        setStageName(profile.name);
      }
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to load your artist registration status.');
    } finally {
      setLoading(false);
    }
  }, [profile?.role, profile?.name]);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (!avatarFile) {
      setAvatarPreview(null);
      return;
    }
    const objectUrl = URL.createObjectURL(avatarFile);
    setAvatarPreview(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [avatarFile]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (stageName.trim().length < 2) {
      setError('Stage name must be at least 2 characters.');
      return;
    }

    setSubmitting(true);
    try {
      await artistApi.submitApplication({
        stageName: stageName.trim(),
        genre,
        bio: bio.trim(),
        portfolioUrl: portfolioUrl.trim() || undefined,
        avatar: avatarFile,
      });
      setSuccessMsg(
        'Your artist application has been submitted! An administrator or moderator will review it shortly.',
      );
      setAvatarFile(null);
      await loadStatus();
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Could not submit your artist application.');
    } finally {
      setSubmitting(false);
    }
  };

  const latest = statusData?.latestApplication || null;
  const isApprovedArtist = Boolean(statusData?.isArtist || profile?.role === 'artist');
  const hasPending = latest?.status === 'pending';

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <span className={styles.overline}>Creator Program</span>
          <h1 className={styles.title}>Become an Artist</h1>
          <p className={styles.subtitle}>
            Apply for a verified artist account to publish tracks, curate playlists, build your
            follower base, and inspect real-time listening statistics.
          </p>
        </div>
        <div className={styles.headerActions}>
          {isApprovedArtist && (
            <Link to="/artist/studio" className={styles.btnPrimary}>
              <Icon name="Mic" size={16} />
              <span>Open Artist Studio</span>
            </Link>
          )}
          <button type="button" className={styles.btn} onClick={loadStatus} disabled={loading}>
            Refresh Status
          </button>
        </div>
      </header>

      {error && <div className={styles.alertError}>{error}</div>}
      {successMsg && <div className={styles.alertSuccess}>{successMsg}</div>}

      {loading ? (
        <div className={styles.card}>
          <p className={styles.cardSub}>Loading your artist application status...</p>
        </div>
      ) : isApprovedArtist ? (
        <div className={styles.card}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
            <div>
              <span className={`${styles.badge} ${styles.badgeApproved}`}>
                <Icon name="Check" size={14} />
                Artist Role Active
              </span>
              <h2 className={styles.cardTitle} style={{ marginTop: 10 }}>
                Welcome to Artist Studio, {statusData?.artist?.name || profile?.name}!
              </h2>
              <p className={styles.cardSub}>
                Your account has been upgraded to the Artist role. You can now upload tracks,
                create public playlists, receive followers, and track your performance stats.
              </p>
            </div>
            <div className={styles.headerActions}>
              <button
                type="button"
                className={styles.btnPrimary}
                onClick={() => navigate('/artist/studio')}
              >
                <Icon name="Music" size={16} />
                <span>Go to Artist Studio</span>
              </button>
              <Link
                to={`/profile/${encodeURIComponent(profile?.username || 'me')}`}
                className={styles.btn}
              >
                View Public Profile
              </Link>
            </div>
          </div>
        </div>
      ) : (
        <div className={styles.splitGrid}>
          <div className={styles.card}>
            {hasPending && latest ? (
              <>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <h2 className={styles.cardTitle}>Application Under Review</h2>
                  <span className={`${styles.badge} ${styles.badgePending}`}>Pending Review</span>
                </div>
                <p className={styles.cardSub}>
                  An administrator or moderator is reviewing your artist registration request. Once
                  approved, your account role will automatically become <strong>Artist</strong>.
                </p>

                <div className={styles.statusMetaGrid}>
                  <div>
                    <span className={styles.metaLabel}>Stage Name</span>
                    <span className={styles.metaValue}>{latest.stageName}</span>
                  </div>
                  <div>
                    <span className={styles.metaLabel}>Primary Genre</span>
                    <span className={styles.metaValue}>{latest.genre || '—'}</span>
                  </div>
                  <div>
                    <span className={styles.metaLabel}>Submitted</span>
                    <span className={styles.metaValue}>
                      {new Date(latest.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                  {latest.portfolioUrl && (
                    <div>
                      <span className={styles.metaLabel}>Portfolio</span>
                      <a
                        href={latest.portfolioUrl}
                        target="_blank"
                        rel="noreferrer"
                        className={styles.metaValue}
                        style={{ color: 'var(--accent-primary)' }}
                      >
                        Open link
                      </a>
                    </div>
                  )}
                </div>

                {latest.bio && (
                  <div>
                    <span className={styles.metaLabel}>Artist Bio</span>
                    <p style={{ margin: '6px 0 0', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                      {latest.bio}
                    </p>
                  </div>
                )}
              </>
            ) : (
              <>
                <div>
                  <h2 className={styles.cardTitle}>Artist Registration Form</h2>
                  <p className={styles.cardSub}>
                    Complete your creator profile below. Applications are reviewed by our Admin and
                    Moderator team.
                  </p>
                </div>

                {latest?.status === 'rejected' && (
                  <div className={styles.alertError}>
                    <strong>Previous application was not approved.</strong>
                    {latest.reviewNotes && (
                      <div style={{ marginTop: 4 }}>Reviewer note: {latest.reviewNotes}</div>
                    )}
                    <div style={{ marginTop: 4 }}>
                      You can update your details below and submit a new application.
                    </div>
                  </div>
                )}

                <form className={styles.form} onSubmit={handleSubmit}>
                  <div className={styles.avatarRow}>
                    <div className={styles.avatarPreview}>
                      {avatarPreview ? (
                        <img src={avatarPreview} alt="Avatar preview" />
                      ) : profile?.avatarUrl ? (
                        <img src={getCoverUrl(profile.avatarUrl)} alt="Current avatar" />
                      ) : (
                        (stageName || profile?.username || 'A').charAt(0).toUpperCase()
                      )}
                    </div>
                    <div className={styles.fileInputWrap}>
                      <label className={styles.label} htmlFor="artist-avatar">
                        Artist Photo <span className={styles.labelHint}>Optional · JPG/PNG/WebP</span>
                      </label>
                      <input
                        id="artist-avatar"
                        type="file"
                        accept="image/*"
                        className={styles.input}
                        onChange={(e) => setAvatarFile(e.target.files?.[0] || null)}
                      />
                    </div>
                  </div>

                  <div className={styles.formRow}>
                    <div className={styles.field}>
                      <label className={styles.label} htmlFor="stage-name">
                        Stage / Artist Name *
                      </label>
                      <input
                        id="stage-name"
                        type="text"
                        required
                        minLength={2}
                        maxLength={80}
                        placeholder="e.g. Luna Waves"
                        className={styles.input}
                        value={stageName}
                        onChange={(e) => setStageName(e.target.value)}
                      />
                    </div>

                    <div className={styles.field}>
                      <label className={styles.label} htmlFor="artist-genre">
                        Primary Genre
                      </label>
                      <select
                        id="artist-genre"
                        className={styles.select}
                        value={genre}
                        onChange={(e) => setGenre(e.target.value)}
                      >
                        {GENRE_OPTIONS.map((g) => (
                          <option key={g} value={g}>
                            {g}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className={styles.field}>
                    <label className={styles.label} htmlFor="artist-bio">
                      Artist Bio
                      <span className={styles.labelHint}>{bio.length}/1000</span>
                    </label>
                    <textarea
                      id="artist-bio"
                      maxLength={1000}
                      placeholder="Tell listeners and reviewers about your music, style, and upcoming releases..."
                      className={styles.textarea}
                      value={bio}
                      onChange={(e) => setBio(e.target.value)}
                    />
                  </div>

                  <div className={styles.field}>
                    <label className={styles.label} htmlFor="portfolio-url">
                      Portfolio / Demo Link <span className={styles.labelHint}>Optional</span>
                    </label>
                    <input
                      id="portfolio-url"
                      type="url"
                      placeholder="https://soundcloud.com/your-name or https://your-site.com"
                      className={styles.input}
                      value={portfolioUrl}
                      onChange={(e) => setPortfolioUrl(e.target.value)}
                    />
                  </div>

                  <div>
                    <button type="submit" className={styles.btnPrimary} disabled={submitting}>
                      <Icon name="Send" size={16} />
                      <span>{submitting ? 'Submitting...' : 'Submit Artist Application'}</span>
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>

          <aside className={styles.card}>
            <div>
              <h2 className={styles.cardTitle}>What You Unlock</h2>
              <p className={styles.cardSub}>
                Once approved by an Admin or Moderator, your account transitions to the Artist role.
              </p>
            </div>
            <ul className={styles.perksList}>
              <li className={styles.perkItem}>
                <span className={styles.perkIcon}>
                  <Icon name="Music" size={18} />
                </span>
                <div>
                  <p className={styles.perkTitle}>Upload & Manage Tracks</p>
                  <p className={styles.perkDesc}>
                    Publish audio tracks with custom cover art and optional Premium-only releases.
                  </p>
                </div>
              </li>
              <li className={styles.perkItem}>
                <span className={styles.perkIcon}>
                  <Icon name="Playlist" size={18} />
                </span>
                <div>
                  <p className={styles.perkTitle}>Create Artist Playlists</p>
                  <p className={styles.perkDesc}>
                    Curate public or private playlists featuring your catalog for fans to stream.
                  </p>
                </div>
              </li>
              <li className={styles.perkItem}>
                <span className={styles.perkIcon}>
                  <Icon name="Users" size={18} />
                </span>
                <div>
                  <p className={styles.perkTitle}>Receive Followers</p>
                  <p className={styles.perkDesc}>
                    Listeners can follow your verified artist profile and keep up with your music.
                  </p>
                </div>
              </li>
              <li className={styles.perkItem}>
                <span className={styles.perkIcon}>
                  <Icon name="Headphones" size={18} />
                </span>
                <div>
                  <p className={styles.perkTitle}>Real-Time Artist Stats</p>
                  <p className={styles.perkDesc}>
                    Monitor total plays, track likes, top songs, and recent followers in Artist Studio.
                  </p>
                </div>
              </li>
            </ul>
          </aside>
        </div>
      )}
    </div>
  );
};

export default BecomeArtistPage;
