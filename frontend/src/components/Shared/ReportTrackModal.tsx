import React, { useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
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
      setError('Please describe the issue when selecting "Other".');
      return;
    }

    if (
      needsRightsInfo &&
      !relationship.trim() &&
      !originalWorkRef.trim() &&
      !statement.trim()
    ) {
      setError(
        'Please provide rights ownership or authorization details for copyright-related reports.',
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
        res?.message || 'Thank you. Your report has been submitted for moderation review.',
      );
    } catch (err: any) {
      setError(
        err?.response?.data?.message ||
          'Unable to submit your report right now. Please try again.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={Boolean(track)}
      onClose={handleClose}
      title="Report Track"
      footer={
        submittedMessage ? (
          <Button onClick={handleClose}>Done</Button>
        ) : (
          <>
            <Button variant="ghost" onClick={handleClose} disabled={submitting}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={handleSubmit}
              disabled={submitting}
            >
              {submitting ? 'Submitting…' : 'Submit Report'}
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
          <h3>Report received</h3>
          <p>{submittedMessage}</p>
          <p className={styles.noticeNote}>
            Our moderation team reviews every report carefully. Submitting a report does not
            automatically remove a track.
          </p>
        </div>
      ) : (
        <form className={styles.form} onSubmit={handleSubmit}>
          <div className={styles.trackSummary}>
            <Icon name="Music" size={18} />
            <div className={styles.trackMeta}>
              <strong>{track.title}</strong>
              <span>{track.artistName || 'Unknown Artist'}</span>
            </div>
          </div>

          <fieldset className={styles.fieldset}>
            <legend className={styles.legend}>Reason for reporting</legend>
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
                    <strong>{opt.label}</strong>
                    <span>{opt.description}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          {needsRightsInfo && (
            <div className={styles.rightsBox}>
              <p className={styles.rightsHeading}>Rights &amp; Authorization Details</p>
              <label className={styles.fieldLabel}>
                <span>Your relationship to the rights holder</span>
                <input
                  type="text"
                  className={styles.input}
                  placeholder="e.g. Rights holder, artist representative, label, listener"
                  value={relationship}
                  maxLength={160}
                  onChange={(e) => setRelationship(e.target.value)}
                />
              </label>
              <label className={styles.fieldLabel}>
                <span>Original work reference (URL, ISRC, or release title)</span>
                <input
                  type="text"
                  className={styles.input}
                  placeholder="Link or reference to the original release"
                  value={originalWorkRef}
                  maxLength={500}
                  onChange={(e) => setOriginalWorkRef(e.target.value)}
                />
              </label>
              <label className={styles.fieldLabel}>
                <span>Authorization / claim summary</span>
                <textarea
                  className={styles.textarea}
                  rows={2}
                  maxLength={1000}
                  placeholder="Briefly explain why this upload is unauthorized or infringes rights..."
                  value={statement}
                  onChange={(e) => setStatement(e.target.value)}
                />
              </label>
            </div>
          )}

          <label className={styles.fieldLabel}>
            <span>
              Additional details {category === 'OTHER' ? '(required)' : '(optional)'}
            </span>
            <textarea
              className={styles.textarea}
              rows={3}
              maxLength={2000}
              placeholder="Provide any helpful timestamps, context, or details..."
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
