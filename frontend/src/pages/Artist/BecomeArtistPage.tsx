import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { artistApi, type MyArtistApplicationResponse } from '@/api/artist.api';
import { useAuth } from '@/hooks/useAuth';
import { Icon } from '@/components/Icons/Icons';
import { getCoverUrl } from '@/utils/urlUtil';
import {
  TurnstileWidget,
  type TurnstileWidgetHandle,
} from '@/components/common/TurnstileWidget';
import styles from './ArtistPages.module.css';
import {
  ArtistLayout,
  ErrorState,
  LoadingState,
  PageHeader,
  StatusBadge,
  SuccessNotice,
} from './components/ArtistUI';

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

const ALLOWED_AVATAR_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

function toSafeBlobImageUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'blob:' && parsed.origin === window.location.origin) {
      return parsed.href;
    }
  } catch {
    return null;
  }
  return null;
}

const BecomeArtistPage: React.FC = () => {
  const { t } = useTranslation();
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
  const [avatarImgError, setAvatarImgError] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaEnabled, setCaptchaEnabled] = useState(false);
  const [captchaError, setCaptchaError] = useState<string | null>(null);
  const turnstileRef = useRef<TurnstileWidgetHandle>(null);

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
      setError(err?.response?.data?.message || t('becomeArtist.loadError'));
    } finally {
      setLoading(false);
    }
  }, [profile?.role, profile?.name, t]);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    setAvatarImgError(false);
    if (!avatarFile || !ALLOWED_AVATAR_MIME_TYPES.has(avatarFile.type)) {
      setAvatarPreview(null);
      return;
    }
    const objectUrl = URL.createObjectURL(avatarFile);
    setAvatarPreview(toSafeBlobImageUrl(objectUrl));
    return () => URL.revokeObjectURL(objectUrl);
  }, [avatarFile, profile?.avatarUrl]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (stageName.trim().length < 2) {
      setError(t('becomeArtist.stageNameMin'));
      return;
    }

    if (captchaEnabled && !captchaToken) {
      setCaptchaError('Please complete the human verification challenge before submitting.');
      return;
    }
    setCaptchaError(null);

    setSubmitting(true);
    try {
      await artistApi.submitApplication({
        stageName: stageName.trim(),
        genre,
        bio: bio.trim(),
        portfolioUrl: portfolioUrl.trim() || undefined,
        avatar: avatarFile,
        captchaToken: captchaToken || undefined,
      });
      setSuccessMsg(t('becomeArtist.submitSuccess'));
      setAvatarFile(null);
      turnstileRef.current?.reset();
      await loadStatus();
    } catch (err: any) {
      turnstileRef.current?.reset();
      setError(err?.response?.data?.message || t('becomeArtist.submitError'));
    } finally {
      setSubmitting(false);
    }
  };

  const latest = statusData?.latestApplication || null;
  const isApprovedArtist = Boolean(statusData?.isArtist || profile?.role === 'artist');
  const hasPending = latest?.status === 'pending';

  return (
    <ArtistLayout showWorkspaceNav={isApprovedArtist}>
      <PageHeader
        overline={t('becomeArtist.overline')}
        title={t('becomeArtist.title')}
        description={t('becomeArtist.subtitle')}
        actions={
          <>
            {isApprovedArtist && (
              <Link to="/artist/studio" className={styles.btnPrimary}>
                <Icon name="Mic" size={16} />
                <span>{t('becomeArtist.openStudio')}</span>
              </Link>
            )}
            <button type="button" className={styles.btn} onClick={loadStatus} disabled={loading}>
              {t('becomeArtist.refreshStatus')}
            </button>
          </>
        }
      />

      {error && <ErrorState message={error} />}
      {successMsg && <SuccessNotice>{successMsg}</SuccessNotice>}

      {loading ? (
        <LoadingState cards={2} withBlock label={t('becomeArtist.loading')} />
      ) : isApprovedArtist ? (
        <div className={styles.card}>
          <div className={styles.rowBetween}>
            <div>
              <StatusBadge tone="success" icon="Check">
                {t('becomeArtist.roleActive')}
              </StatusBadge>
              <h2 className={`${styles.cardTitle} ${styles.spacedTop}`}>
                {t('becomeArtist.welcomeStudio', { name: statusData?.artist?.name || profile?.name || '' })}
              </h2>
              <p className={styles.cardSub}>{t('becomeArtist.approvedDesc')}</p>
            </div>
            <div className={styles.headerActions}>
              <button
                type="button"
                className={styles.btnPrimary}
                onClick={() => navigate('/artist/studio')}
              >
                <Icon name="Music" size={16} />
                <span>{t('becomeArtist.goToStudio')}</span>
              </button>
              <Link
                to={`/profile/${encodeURIComponent(profile?.username || 'me')}`}
                className={styles.btn}
              >
                {t('becomeArtist.viewPublicProfile')}
              </Link>
            </div>
          </div>
        </div>
      ) : (
        <div className={styles.splitGrid}>
          <div className={styles.card}>
            {hasPending && latest ? (
              <>
                <div className={styles.rowBetween}>
                  <h2 className={styles.cardTitle}>{t('becomeArtist.underReview')}</h2>
                  <StatusBadge tone="warning">{t('becomeArtist.pendingBadge')}</StatusBadge>
                </div>
                <p className={styles.cardSub}>{t('becomeArtist.pendingDesc')}</p>

                <div className={styles.statusMetaGrid}>
                  <div>
                    <span className={styles.metaLabel}>{t('becomeArtist.stageName')}</span>
                    <span className={styles.metaValue}>{latest.stageName}</span>
                  </div>
                  <div>
                    <span className={styles.metaLabel}>{t('becomeArtist.primaryGenre')}</span>
                    <span className={styles.metaValue}>{latest.genre || '—'}</span>
                  </div>
                  <div>
                    <span className={styles.metaLabel}>{t('becomeArtist.submitted')}</span>
                    <span className={styles.metaValue}>
                      {new Date(latest.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                  {latest.portfolioUrl && (
                    <div>
                      <span className={styles.metaLabel}>{t('becomeArtist.portfolio')}</span>
                      <a
                        href={latest.portfolioUrl}
                        target="_blank"
                        rel="noreferrer"
                        className={`${styles.metaValue} ${styles.metaLink}`}
                      >
                        {t('becomeArtist.openLink')}
                      </a>
                    </div>
                  )}
                </div>

                {latest.bio && (
                  <div>
                    <span className={styles.metaLabel}>{t('becomeArtist.artistBio')}</span>
                    <p className={styles.itemBody}>
                      {latest.bio}
                    </p>
                  </div>
                )}
              </>
            ) : (
              <>
                <div>
                  <h2 className={styles.cardTitle}>{t('becomeArtist.formTitle')}</h2>
                  <p className={styles.cardSub}>{t('becomeArtist.formSubtitle')}</p>
                </div>

                {latest?.status === 'rejected' && (
                  <div className={styles.alertError}>
                    <strong>{t('becomeArtist.rejectedTitle')}</strong>
                    {latest.reviewNotes && (
                      <div style={{ marginTop: 4 }}>
                        {t('becomeArtist.reviewerNote', { note: latest.reviewNotes })}
                      </div>
                    )}
                    <div style={{ marginTop: 4 }}>{t('becomeArtist.rejectedRetry')}</div>
                  </div>
                )}

                <form className={styles.form} onSubmit={handleSubmit}>
                  <div className={styles.avatarRow}>
                    <div className={styles.avatarPreview}>
                      {toSafeBlobImageUrl(avatarPreview) && !avatarImgError ? (
                        <img
                          src={toSafeBlobImageUrl(avatarPreview) || undefined}
                          alt={t('becomeArtist.artistPhoto')}
                          onError={() => setAvatarImgError(true)}
                        />
                      ) : profile?.avatarUrl && !avatarImgError ? (
                        <img
                          src={getCoverUrl(profile.avatarUrl)}
                          alt={t('becomeArtist.artistPhoto')}
                          onError={() => setAvatarImgError(true)}
                        />
                      ) : (
                        <span>{(stageName || profile?.username || 'A').charAt(0).toUpperCase()}</span>
                      )}
                    </div>
                    <div className={styles.fileInputWrap}>
                      <label className={styles.label} htmlFor="artist-avatar">
                        {t('becomeArtist.artistPhoto')}{' '}
                        <span className={styles.labelHint}>{t('becomeArtist.photoHint')}</span>
                      </label>
                      <input
                        id="artist-avatar"
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif"
                        className={styles.input}
                        onChange={(e) => {
                          const selected = e.target.files?.[0] || null;
                          if (selected && !ALLOWED_AVATAR_MIME_TYPES.has(selected.type)) {
                            setError('Please select a JPEG, PNG, WebP, or GIF image.');
                            setAvatarFile(null);
                            return;
                          }
                          setAvatarFile(selected);
                        }}
                      />
                    </div>
                  </div>

                  <div className={styles.formRow}>
                    <div className={styles.field}>
                      <label className={styles.label} htmlFor="stage-name">
                        {t('becomeArtist.stageNameLabel')}
                      </label>
                      <input
                        id="stage-name"
                        type="text"
                        required
                        minLength={2}
                        maxLength={80}
                        placeholder={t('becomeArtist.stageNamePlaceholder')}
                        className={styles.input}
                        value={stageName}
                        onChange={(e) => setStageName(e.target.value)}
                      />
                    </div>

                    <div className={styles.field}>
                      <label className={styles.label} htmlFor="artist-genre">
                        {t('becomeArtist.primaryGenre')}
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
                      {t('becomeArtist.artistBio')}
                      <span className={styles.labelHint}>{bio.length}/1000</span>
                    </label>
                    <textarea
                      id="artist-bio"
                      maxLength={1000}
                      placeholder={t('becomeArtist.bioPlaceholder')}
                      className={styles.textarea}
                      value={bio}
                      onChange={(e) => setBio(e.target.value)}
                    />
                  </div>

                  <div className={styles.field}>
                    <label className={styles.label} htmlFor="portfolio-url">
                      {t('becomeArtist.portfolioLabel')}{' '}
                      <span className={styles.labelHint}>{t('becomeArtist.optional')}</span>
                    </label>
                    <input
                      id="portfolio-url"
                      type="url"
                      placeholder={t('becomeArtist.portfolioPlaceholder')}
                      className={styles.input}
                      value={portfolioUrl}
                      onChange={(e) => setPortfolioUrl(e.target.value)}
                    />
                  </div>

                  <TurnstileWidget
                    ref={turnstileRef}
                    action="artist_application"
                    onTokenChange={(tok) => {
                      setCaptchaToken(tok);
                      if (tok) setCaptchaError(null);
                    }}
                    onAvailabilityChange={setCaptchaEnabled}
                    error={captchaError}
                  />

                  <div>
                    <button type="submit" className={styles.btnPrimary} disabled={submitting}>
                      <Icon name="Send" size={16} />
                      <span>
                        {submitting ? t('becomeArtist.submitting') : t('becomeArtist.submitButton')}
                      </span>
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>

          <aside className={styles.card}>
            <div>
              <h2 className={styles.cardTitle}>{t('becomeArtist.unlockTitle')}</h2>
              <p className={styles.cardSub}>{t('becomeArtist.unlockSubtitle')}</p>
            </div>
            <ul className={styles.perksList}>
              <li className={styles.perkItem}>
                <span className={styles.perkIcon}>
                  <Icon name="Music" size={18} />
                </span>
                <div>
                  <p className={styles.perkTitle}>{t('becomeArtist.perk1Title')}</p>
                  <p className={styles.perkDesc}>{t('becomeArtist.perk1Desc')}</p>
                </div>
              </li>
              <li className={styles.perkItem}>
                <span className={styles.perkIcon}>
                  <Icon name="Playlist" size={18} />
                </span>
                <div>
                  <p className={styles.perkTitle}>{t('becomeArtist.perk2Title')}</p>
                  <p className={styles.perkDesc}>{t('becomeArtist.perk2Desc')}</p>
                </div>
              </li>
              <li className={styles.perkItem}>
                <span className={styles.perkIcon}>
                  <Icon name="Users" size={18} />
                </span>
                <div>
                  <p className={styles.perkTitle}>{t('becomeArtist.perk3Title')}</p>
                  <p className={styles.perkDesc}>{t('becomeArtist.perk3Desc')}</p>
                </div>
              </li>
              <li className={styles.perkItem}>
                <span className={styles.perkIcon}>
                  <Icon name="Headphones" size={18} />
                </span>
                <div>
                  <p className={styles.perkTitle}>{t('becomeArtist.perk4Title')}</p>
                  <p className={styles.perkDesc}>{t('becomeArtist.perk4Desc')}</p>
                </div>
              </li>
            </ul>
          </aside>
        </div>
      )}
    </ArtistLayout>
  );
};

export default BecomeArtistPage;
