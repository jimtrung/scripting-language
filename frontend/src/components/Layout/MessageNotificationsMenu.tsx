import React, { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { useTranslation } from 'react-i18next';
import type { RootState } from '../../store/store';
import {
  clearNotifications,
  markNotificationsRead,
  setSoundEnabled,
} from '../../store/slices/messagingSlice';
import { Icon } from '../Icons/Icons';
import styles from './MessageNotificationsMenu.module.css';

interface MessageNotificationsMenuProps {
  onNavigate?: () => void;
}

export const MessageNotificationsMenu: React.FC<MessageNotificationsMenuProps> = ({
  onNavigate,
}) => {
  const { i18n } = useTranslation();
  const isVi = i18n.language?.startsWith('vi');
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const notifications = useSelector((state: RootState) => state.messaging.notifications);
  const totalUnreadCount = useSelector((state: RootState) => state.messaging.totalUnreadCount);
  const soundEnabled = useSelector((state: RootState) => state.messaging.soundEnabled);

  const unreadNotifCount = notifications.filter((n) => !n.read).length;
  const badgeCount = Math.max(unreadNotifCount, totalUnreadCount);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', handleOutside);
    return () => document.removeEventListener('pointerdown', handleOutside);
  }, [open]);

  const handleOpenNotification = (conversationId: string) => {
    dispatch(markNotificationsRead(conversationId));
    setOpen(false);
    onNavigate?.();
    navigate(`/messages/${conversationId}`);
  };

  return (
    <div className={styles.wrap} ref={wrapRef}>
      <button
        type="button"
        className={styles.bellBtn}
        onClick={() => setOpen((v) => !v)}
        aria-label={`Message notifications${badgeCount > 0 ? ` (${badgeCount} unread)` : ''}`}
        aria-expanded={open}
      >
        <Icon name="Bell" size={18} />
        {badgeCount > 0 && (
          <span className={styles.badge}>{badgeCount > 99 ? '99+' : badgeCount}</span>
        )}
      </button>

      {open && (
        <div className={styles.popover} role="dialog" aria-label="Message notifications">
          <div className={styles.header}>
            <span className={styles.title}>{isVi ? 'Thông báo' : 'Notifications'}</span>
            <div className={styles.headerActions}>
              <button
                type="button"
                className={styles.smallAction}
                onClick={() => dispatch(setSoundEnabled(!soundEnabled))}
                aria-pressed={soundEnabled}
                title={soundEnabled ? (isVi ? 'Tắt âm thanh' : 'Mute sound') : (isVi ? 'Bật âm thanh' : 'Enable sound')}
              >
                <Icon name={soundEnabled ? 'VolumeHigh' : 'VolumeMute'} size={14} />
              </button>
              {notifications.length > 0 && (
                <button
                  type="button"
                  className={styles.smallAction}
                  onClick={() => dispatch(clearNotifications())}
                >
                  {isVi ? 'Xóa' : 'Clear'}
                </button>
              )}
            </div>
          </div>

          <div className={styles.list}>
            {notifications.length === 0 ? (
              <p className={styles.empty}>
                {isVi ? 'Không có thông báo tin nhắn mới.' : 'No new message notifications.'}
              </p>
            ) : (
              notifications.map((item) => {
                const preview =
                  item.messageType === 'TRACK'
                    ? `Shared track: ${(item.metadata as any)?.title || 'Song'}`
                    : item.messageType === 'PLAYLIST'
                      ? `Shared playlist: ${(item.metadata as any)?.name || 'Playlist'}`
                      : item.messageType === 'ARTIST'
                        ? `Shared artist: ${(item.metadata as any)?.name || 'Artist'}`
                        : item.content;

                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`${styles.item} ${!item.read ? styles.itemUnread : ''}`}
                    onClick={() => handleOpenNotification(item.conversationId)}
                  >
                    <span className={styles.sender}>
                      {item.sender?.name || item.sender?.username || 'New message'}
                    </span>
                    <span className={styles.preview}>{preview}</span>
                  </button>
                );
              })
            )}
          </div>

          <button
            type="button"
            className={styles.footerLink}
            onClick={() => {
              setOpen(false);
              onNavigate?.();
              navigate('/messages');
            }}
          >
            {isVi ? 'Mở tin nhắn' : 'Open Messages'}
          </button>
        </div>
      )}
    </div>
  );
};

export default MessageNotificationsMenu;
