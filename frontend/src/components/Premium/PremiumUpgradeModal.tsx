import React from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { RootState } from '../../store/store';
import { closePremiumGate } from '../../store/uiSlice';
import Modal from '../common/Modal';
import Button from '../Shared/Button';
import { getCoverUrl } from '../../utils/urlUtil';

const PremiumUpgradeModal: React.FC = () => {
  const { t, i18n } = useTranslation();
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const track = useSelector((state: RootState) => state.ui.premiumGateTrack);

  if (!track) return null;

  const isVi = (i18n.language || 'vi').startsWith('vi');
  const coverUrl = getCoverUrl(track.coverUrl);

  const handleClose = () => {
    dispatch(closePremiumGate());
  };

  const handleUpgrade = () => {
    dispatch(closePremiumGate());
    navigate('/premium');
  };

  return (
    <Modal
      isOpen={Boolean(track)}
      onClose={handleClose}
      title={t('premium.exclusiveModalTitle', {
        defaultValue: isVi ? 'Bài hát dành riêng cho Premium' : 'Premium Exclusive Track',
      })}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 14,
            padding: 12,
            borderRadius: 'var(--radius-md)',
            background: 'var(--bg-tertiary)',
            border: '1px solid var(--status-purple-border, var(--border-strong))',
          }}
        >
          {coverUrl && (
            <img
              src={coverUrl}
              alt={track.title}
              style={{
                width: 56,
                height: 56,
                borderRadius: 'var(--radius-sm)',
                objectFit: 'cover',
                flexShrink: 0,
              }}
            />
          )}
          <div style={{ minWidth: 0, flex: 1 }}>
            <span
              style={{
                display: 'inline-block',
                padding: '2px 8px',
                borderRadius: 'var(--radius-full)',
                fontSize: '0.65rem',
                fontFamily: 'var(--font-mono)',
                fontWeight: 700,
                letterSpacing: '0.06em',
                textTransform: 'uppercase',
                background: 'var(--status-purple-bg)',
                border: '1px solid var(--status-purple-border)',
                color: 'var(--status-purple)',
                marginBottom: 4,
              }}
            >
              PREMIUM
            </span>
            <div
              style={{
                fontWeight: 700,
                color: 'var(--text-primary)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {track.title}
            </div>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              {track.artistName || 'Unknown Artist'}
            </div>
          </div>
        </div>

        <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
          {t('premium.exclusiveModalDesc', {
            defaultValue: isVi
              ? 'Bài hát này chỉ dành cho thành viên Resonance Premium. Nâng cấp tài khoản ngay để nghe không giới hạn, chất lượng lossless và không quảng cáo.'
              : 'This track is exclusive to Resonance Premium members. Upgrade now to unlock unlimited listening, lossless audio, and ad-free playback.',
          })}
        </p>

        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 4 }}>
          <Button type="button" variant="secondary" onClick={handleClose}>
            {t('premium.exclusiveModalLater', {
              defaultValue: isVi ? 'Để sau' : 'Maybe later',
            })}
          </Button>
          <Button type="button" variant="primary" onClick={handleUpgrade}>
            {t('premium.exclusiveModalCta', {
              defaultValue: isVi ? 'Mua Premium ngay' : 'Upgrade to Premium',
            })}
          </Button>
        </div>
      </div>
    </Modal>
  );
};

export default PremiumUpgradeModal;
