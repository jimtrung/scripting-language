import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Modal from '../../components/Shared/Modal';
import Button from '../../components/Shared/Button';
import CachedImage from '../../components/Shared/CachedImage';
import { messagingApi } from '../../api/messaging.api';
import { getCoverUrl } from '../../utils/urlUtil';
import { fallbackArtwork } from '../../utils/artwork';
import type { MessagingUser } from '../../types/messaging.types';
import styles from './MessagesPage.module.css';

interface NewConversationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onStartConversation: (targetUserId: string) => Promise<void>;
}

export const NewConversationModal: React.FC<NewConversationModalProps> = ({
  isOpen,
  onClose,
  onStartConversation,
}) => {
  const { i18n } = useTranslation();
  const isVi = i18n.language?.startsWith('vi');
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<MessagingUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [startingId, setStartingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await messagingApi.searchUsers(query, 15);
        if (!cancelled) {
          setUsers(res.users || []);
        }
      } catch (err: any) {
        if (!cancelled) {
          setError(err?.response?.data?.message || 'Unable to search users');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isOpen, query]);

  const handleStart = async (userId: string) => {
    setStartingId(userId);
    setError(null);
    try {
      await onStartConversation(userId);
      setQuery('');
      onClose();
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Unable to start conversation');
    } finally {
      setStartingId(null);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={isVi ? 'Tin nhắn mới' : 'New Message'}>
      <div className={styles.shareModalBody}>
        <input
          type="search"
          className={styles.modalInput}
          placeholder={
            isVi
              ? 'Tìm người nghe hoặc nghệ sĩ theo tên đăng nhập...'
              : 'Search listeners or artists by username...'
          }
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoFocus
          aria-label={isVi ? 'Tìm người dùng để nhắn tin' : 'Search users to message'}
        />

        {error && <p className={styles.modalError} role="alert">{error}</p>}

        <div className={styles.shareList}>
          {loading ? (
            <p className={styles.modalEmpty}>{isVi ? 'Đang tìm kiếm…' : 'Searching…'}</p>
          ) : users.length === 0 ? (
            <p className={styles.modalEmpty}>{isVi ? 'Không tìm thấy người dùng nào.' : 'No users found.'}</p>
          ) : (
            users.map((u) => (
              <div key={u.id} className={styles.shareRow}>
                <div className={`${styles.shareThumb} ${styles.shareThumbRound}`}>
                  {u.avatarUrl ? (
                    <CachedImage
                      src={getCoverUrl(u.avatarUrl)}
                      fallbackSrc={fallbackArtwork(u.id)}
                      alt={u.name}
                      fallbackIcon="User"
                      iconSize={18}
                      width={40}
                      height={40}
                      sizes="40px"
                    />
                  ) : (
                    <span className={styles.avatarInitialSmall}>
                      {(u.name || u.username || '?').charAt(0).toUpperCase()}
                    </span>
                  )}
                  {u.online && <span className={styles.onlineDotSmall} aria-label="Online" />}
                </div>
                <div className={styles.shareInfo}>
                  <span className={styles.shareTitle}>
                    {u.name}
                    {u.role === 'artist' && <span className={styles.roleTag}>ARTIST</span>}
                  </span>
                  <span className={styles.shareSub}>@{u.username}</span>
                </div>
                <Button
                  size="sm"
                  disabled={startingId !== null}
                  onClick={() => handleStart(u.id)}
                >
                  {startingId === u.id
                    ? isVi ? 'Đang mở…' : 'Opening…'
                    : isVi ? 'Nhắn tin' : 'Chat'}
                </Button>
              </div>
            ))
          )}
        </div>
      </div>
    </Modal>
  );
};

export default NewConversationModal;
