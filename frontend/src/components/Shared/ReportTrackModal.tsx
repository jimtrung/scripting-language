import React, { useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useTranslation } from 'react-i18next';
import type { RootState } from '../../store/store';
import { closeReportTrackModal } from '../../store/uiSlice';
import {
  REPORT_CATEGORY_OPTIONS,
  reportingApi,
  type ReportCategory,
} from '../../api/reporting.api';
import Modal from './Modal';
import Button from './Button';
import { Icon } from '../Icons/Icons';
import styles from './ReportTrackModal.module.css';

export const ReportTrackModal: React.FC = () => {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const track = useSelector((state: RootState) => state.ui.reportTrackTarget);

  const [category, setCategory] = useState<ReportCategory>('COPYRIGHT_INFRINGEMENT');
  const [description, setDescription] = useState('');
  const [relationship, setRelationship] = useState('');
  const [originalWorkRef, setOriginalWorkRef] = useState('');
  const [statement, setStatement] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedMessage, setSubmittedMessage] = useState<string | null>(null);

  useEffect(() => {
    if (track) {
      setCategory('COPYRIGHT_INFRINGEMENT');
      setDescription('');
      setRelationship('');
      setOriginalWorkRef('');
      setStatement('');
      setError(null);
      setSubmittedMessage(null);
    }
  }, [track?.id]);

  if (!track) return null;

  const selectedOption = REPORT_CATEGORY_OPTIONS.find((opt) => opt.value === category);
  const needsRightsInfo = Boolean(selectedOption?.requiresRightsInfo);

  const handleClose = () => {
    dispatch(closeReportTrackModal());
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (category === 'OTHER' && !description.trim()) {
      setError(
        t('reportTrack.errorOtherRequired', {
          defaultValue: 'Please describe the issue when selecting "Other".',
        }),
      );
      return;
    }

    if (
      needsRightsInfo &&
      !relationship.trim() &&
      !originalWorkRef.trim() &&
      !statement.trim()
    ) {
      setError(
        t('reportTrack.errorRightsRequired', {
          defaultValue:
            'Please provide rights ownership or authorization details for copyright-related reports.',
        }),
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await reportingApi.submitTrackReport(track.id, {
        category,
        description: description.trim(),
        ...(needsRightsInfo
          ? {
              rightsClaimInfo: {
                relationship: relationship.trim(),
                originalWorkRef: originalWorkRef.trim(),
                statement: statement.trim(),
              },
            }
          : {}),
      });
      setSubmittedMessage(
        res?.message ||
          t('reportTrack.defaultSuccess', {
            defaultValue: 'Thank you. Your report has been submitted for moderation review.',
          }),
      );
    } catch (err: any) {
      setError(
        err?.response?.data?.message ||
          t('reportTrack.errorSubmitFailed', {
            defaultValue: 'Unable to submit your report right now. Please try again.',
          }),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={Boolean(track)}
      onClose={handleClose}
      title={t('reportTrack.title', { defaultValue: 'Report Track' })}
      footer={
        submittedMessage ? (
          <Button onClick={handleClose}>{t('reportTrack.done', { defaultValue: 'Done' })}</Button>
        ) : (
          <>
            <Button variant="ghost" onClick={handleClose} disabled={submitting}>
              {t('reportTrack.cancel', { defaultValue: 'Cancel' })}
            </Button>
            <Button
              variant="danger"
              onClick={handleSubmit}
              disabled={submitting}
            >
              {submitting
                ? t('reportTrack.submitting', { defaultValue: 'Submitting…' })
                : t('reportTrack.submit', { defaultValue: 'Submit Report' })}
            </Button>
          </>
        )
      }
    >
      {submittedMessage ? (
        <div className={styles.successState} role="status">
          <div className={styles.successIcon}>
            <Icon name="Check" size={24} />
          </div>
          <h3>{t('reportTrack.receivedTitle', { defaultValue: 'Report received' })}</h3>
          <p>{submittedMessage}</p>
          <p className={styles.noticeNote}>
            {t('reportTrack.reviewNotice', {
              defaultValue:
                'Our moderation team reviews every report carefully. Submitting a report does not automatically remove a track.',
            })}
          </p>
        </div>
      ) : (
        <form className={styles.form} onSubmit={handleSubmit}>
          <div className={styles.trackSummary}>
            <Icon name="Music" size={18} />
            <div className={styles.trackMeta}>
              <strong>{track.title}</strong>
              <span>
                {track.artistName ||
                  t('reportTrack.unknownArtist', { defaultValue: 'Unknown Artist' })}
              </span>
            </div>
          </div>

          <fieldset className={styles.fieldset}>
            <legend className={styles.legend}>
              {t('reportTrack.reasonLegend', { defaultValue: 'Reason for reporting' })}
            </legend>
            <div className={styles.categoryList}>
              {REPORT_CATEGORY_OPTIONS.map((opt) => (
                <label
                  key={opt.value}
                  className={`${styles.categoryOption} ${
                    category === opt.value ? styles.categoryOptionActive : ''
                  }`}
                >
                  <input
                    type="radio"
                    name="report-category"
                    value={opt.value}
                    checked={category === opt.value}
                    onChange={() => setCategory(opt.value)}
                  />
                  <span className={styles.categoryText}>
                    <strong>
                      {t(`reportTrack.categories.${opt.value}.label`, {
                        defaultValue: opt.label,
                      })}
                    </strong>
                    <span>
                      {t(`reportTrack.categories.${opt.value}.description`, {
                        defaultValue: opt.description,
                      })}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          {needsRightsInfo && (
            <div className={styles.rightsBox}>
              <p className={styles.rightsHeading}>
                {t('reportTrack.rightsHeading', {
                  defaultValue: 'Rights & Authorization Details',
                })}
              </p>
              <label className={styles.fieldLabel}>
                <span>
                  {t('reportTrack.relationshipLabel', {
                    defaultValue: 'Your relationship to the rights holder',
                  })}
                </span>
                <input
                  type="text"
                  className={styles.input}
                  placeholder={t('reportTrack.relationshipPlaceholder', {
                    defaultValue:
                      'e.g. Rights holder, artist representative, label, listener',
                  })}
                  value={relationship}
                  maxLength={160}
                  onChange={(e) => setRelationship(e.target.value)}
                />
              </label>
              <label className={styles.fieldLabel}>
                <span>
                  {t('reportTrack.originalWorkLabel', {
                    defaultValue: 'Original work reference (URL, ISRC, or release title)',
                  })}
                </span>
                <input
                  type="text"
                  className={styles.input}
                  placeholder={t('reportTrack.originalWorkPlaceholder', {
                    defaultValue: 'Link or reference to the original release',
                  })}
                  value={originalWorkRef}
                  maxLength={500}
                  onChange={(e) => setOriginalWorkRef(e.target.value)}
                />
              </label>
              <label className={styles.fieldLabel}>
                <span>
                  {t('reportTrack.statementLabel', {
                    defaultValue: 'Authorization / claim summary',
                  })}
                </span>
                <textarea
                  className={styles.textarea}
                  rows={2}
                  maxLength={1000}
                  placeholder={t('reportTrack.statementPlaceholder', {
                    defaultValue:
                      'Briefly explain why this upload is unauthorized or infringes rights...',
                  })}
                  value={statement}
                  onChange={(e) => setStatement(e.target.value)}
                />
              </label>
            </div>
          )}

          <label className={styles.fieldLabel}>
            <span>
              {t('reportTrack.additionalDetails', { defaultValue: 'Additional details' })}{' '}
              {category === 'OTHER'
                ? t('reportTrack.required', { defaultValue: '(required)' })
                : t('reportTrack.optional', { defaultValue: '(optional)' })}
            </span>
            <textarea
              className={styles.textarea}
              rows={3}
              maxLength={2000}
              placeholder={t('reportTrack.descriptionPlaceholder', {
                defaultValue: 'Provide any helpful timestamps, context, or details...',
              })}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>

          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
        </form>
      )}
    </Modal>
  );
};

export default ReportTrackModal;
