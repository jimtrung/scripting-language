import styles from './SearchPage.module.css';

interface SkeletonRowProps {
  count: number;
  label: string;
}

/**
 * Loading skeleton shown while the catalogue request is in flight.
 * Bars are decorative; screen readers get the localized label instead.
 */
const SkeletonRow = ({ count, label }: SkeletonRowProps) => {
  return (
    <div className={styles.skeletonWrap} role="status" aria-live="polite">
      <span className="visually-hidden">{label}</span>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className={styles.skeletonRow} aria-hidden="true">
          <span className={styles.skeletonIndex} />
          <span className={styles.skeletonCover} />
          <span className={styles.skeletonLines}>
            <span className={styles.skeletonLine} style={{ width: '62%' }} />
            <span className={`${styles.skeletonLine} ${styles.skeletonLineShort}`} style={{ width: '34%' }} />
          </span>
        </div>
      ))}
    </div>
  );
};

export default SkeletonRow;
