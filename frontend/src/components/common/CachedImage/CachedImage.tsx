import React, { useState, useEffect } from 'react';
import { Icon } from '@/components/Icons/Icons';
import styles from './CachedImage.module.css';

interface CachedImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  src?: string;
  alt?: string;
  className?: string;
  fallbackIcon?: React.ComponentProps<typeof Icon>['name'];
  fallbackSrc?: string;
  iconSize?: number;
  objectFit?: 'cover' | 'contain' | 'fill' | 'none' | 'scale-down';
}

const CachedImage: React.FC<CachedImageProps> = ({
  src,
  alt = 'image',
  className = '',
  fallbackIcon = 'Music',
  fallbackSrc,
  iconSize = 24,
  objectFit = 'cover',
  ...rest
}) => {
  const [activeSrc, setActiveSrc] = useState<string | undefined>(src || fallbackSrc);
  const [isLoaded, setIsLoaded] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [usingFallback, setUsingFallback] = useState(!src && Boolean(fallbackSrc));

  useEffect(() => {
    const initialSrc = src || fallbackSrc;
    setActiveSrc(initialSrc);
    setIsLoaded(false);
    setHasError(false);
    setUsingFallback(!src && Boolean(fallbackSrc));
  }, [src, fallbackSrc]);

  const handleLoad = () => setIsLoaded(true);

  const handleError = () => {
    if (!usingFallback && fallbackSrc && fallbackSrc !== activeSrc) {
      setUsingFallback(true);
      setIsLoaded(false);
      setActiveSrc(fallbackSrc);
      return;
    }
    setHasError(true);
  };

  const showPlaceholder = !activeSrc || hasError || !isLoaded;

  return (
    <div className={`${styles.imageContainer} ${className}`}>
      {showPlaceholder && (
        <div className={styles.placeholder}>
          <Icon name={fallbackIcon} size={iconSize} />
        </div>
      )}

      {activeSrc && !hasError && (
        <img
          src={activeSrc}
          alt={alt}
          decoding="async"
          loading="lazy"
          onLoad={handleLoad}
          onError={handleError}
          className={`${styles.image} ${isLoaded ? styles.loaded : ''}`}
          style={{ objectFit }}
          {...rest}
        />
      )}
    </div>
  );
};

export default CachedImage;
