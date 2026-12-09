import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Icon } from '@/components/Icons/Icons';
import {
  buildImageSrcSet,
  optimizeExternalImageUrl,
} from '@/utils/imageVariants';
import styles from './CachedImage.module.css';

interface CachedImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  src?: string;
  alt?: string;
  className?: string;
  fallbackIcon?: React.ComponentProps<typeof Icon>['name'];
  fallbackSrc?: string;
  iconSize?: number;
  objectFit?: 'cover' | 'contain' | 'fill' | 'none' | 'scale-down';
  /** Mark above-the-fold critical images to disable lazy loading. */
  priority?: boolean;
}

const CachedImage: React.FC<CachedImageProps> = ({
  src,
  alt = 'image',
  className = '',
  fallbackIcon = 'Music',
  fallbackSrc,
  iconSize = 24,
  objectFit = 'cover',
  priority = false,
  sizes,
  srcSet,
  loading,
  width,
  height,
  ...rest
}) => {
  const numericWidth = typeof width === 'number' ? width : parseInt(String(width || ''), 10);
  const targetMaxWidth = Number.isFinite(numericWidth) && numericWidth > 0 ? numericWidth * 2 : 300;
  const resolvedPrimary = useMemo(
    () => optimizeExternalImageUrl(src, targetMaxWidth),
    [src, targetMaxWidth],
  );

  const [activeSrc, setActiveSrc] = useState<string | undefined>(
    resolvedPrimary || fallbackSrc,
  );
  const [isLoaded, setIsLoaded] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [usingFallback, setUsingFallback] = useState(
    !resolvedPrimary && Boolean(fallbackSrc),
  );
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    const initialSrc = resolvedPrimary || fallbackSrc;
    setActiveSrc(initialSrc);
    setHasError(false);
    setUsingFallback(!resolvedPrimary && Boolean(fallbackSrc));
    // Immediately mark loaded if already in browser memory cache
    if (
      imgRef.current &&
      imgRef.current.complete &&
      imgRef.current.naturalWidth > 0 &&
      imgRef.current.getAttribute('src') === initialSrc
    ) {
      setIsLoaded(true);
    } else {
      setIsLoaded(false);
    }
  }, [resolvedPrimary, fallbackSrc]);

  const computedSrcSet = useMemo(() => {
    if (srcSet) return srcSet;
    return buildImageSrcSet(activeSrc);
  }, [srcSet, activeSrc]);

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
          ref={imgRef}
          src={activeSrc}
          srcSet={computedSrcSet}
          sizes={computedSrcSet ? sizes || '100vw' : sizes}
          width={width}
          height={height}
          alt={alt}
          decoding="async"
          loading={loading ?? (priority ? 'eager' : 'lazy')}
          fetchPriority={priority ? 'high' : 'auto'}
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
