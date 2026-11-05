import React, { useState, useEffect, useRef } from 'react';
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

// Global cache to store object URLs for images
const globalImageCache = new Map<string, string>();
// Keep track of pending requests to avoid duplicate fetches
const pendingRequests = new Map<string, Promise<string>>();
// Remember failed URLs so dozens of cards sharing a broken cover do not retry it
const failedRequests = new Set<string>();
const warnedFailures = new Set<string>();

const fetchImageAsBlob = async (url: string): Promise<string> => {
  if (globalImageCache.has(url)) {
    return globalImageCache.get(url)!;
  }

  if (pendingRequests.has(url)) {
    return pendingRequests.get(url)!;
  }

  const promise = fetch(url, { cache: 'force-cache' })
    .then(res => {
      if (!res.ok) throw new Error(`Image request failed with ${res.status}`);
      return res.blob();
    })
    .then(blob => {
      const objectUrl = URL.createObjectURL(blob);
      globalImageCache.set(url, objectUrl);
      pendingRequests.delete(url);
      return objectUrl;
    })
    .catch(err => {
      failedRequests.add(url);
      pendingRequests.delete(url);
      throw err;
    });

  pendingRequests.set(url, promise);
  return promise;
};

const resolveImageSource = (url: string): Promise<string> => {
  if (url.startsWith('data:') || url.startsWith('blob:')) {
    return Promise.resolve(url);
  }

  if (failedRequests.has(url)) {
    return Promise.reject(new Error('Image previously failed to load'));
  }

  return fetchImageAsBlob(url);
};

const warnImageFailure = (url: string, error: unknown) => {
  if (warnedFailures.has(url)) return;
  warnedFailures.add(url);
  console.warn(`Failed to load image from ${url}:`, error);
};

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
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [usingFallback, setUsingFallback] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const primarySrc = src || fallbackSrc;

    if (!primarySrc) {
      setObjectUrl(null);
      setIsLoaded(false);
      setHasError(false);
      setUsingFallback(false);
      return;
    }

    let active = true;
    setObjectUrl(null);
    setIsLoaded(false);
    setHasError(false);
    setUsingFallback(false);

    const load = async () => {
      try {
        const url = await resolveImageSource(primarySrc);
        if (active) setObjectUrl(url);
        return;
      } catch (error) {
        warnImageFailure(primarySrc, error);
      }

      if (!fallbackSrc || fallbackSrc === primarySrc) {
        if (active) setHasError(true);
        return;
      }

      try {
        const url = await resolveImageSource(fallbackSrc);
        if (active) {
          setUsingFallback(true);
          setObjectUrl(url);
        }
      } catch (error) {
        warnImageFailure(fallbackSrc, error);
        if (active) setHasError(true);
      }
    };

    load();

    return () => {
      active = false;
    };
  }, [src, fallbackSrc]);

  const handleLoad = () => setIsLoaded(true);

  const handleError = () => {
    if (usingFallback || !fallbackSrc || fallbackSrc === src) {
      setHasError(true);
      return;
    }

    setUsingFallback(true);
    resolveImageSource(fallbackSrc)
      .then((url) => {
        if (!mountedRef.current) return;
        setIsLoaded(false);
        setHasError(false);
        setObjectUrl(url);
      })
      .catch((error) => {
        warnImageFailure(fallbackSrc, error);
        if (mountedRef.current) setHasError(true);
      });
  };

  const showPlaceholder = !objectUrl || hasError || !isLoaded;

  return (
    <div className={`${styles.imageContainer} ${className}`}>
      {/* Background Icon Placeholder */}
      {showPlaceholder && (
        <div className={styles.placeholder}>
          <Icon name={fallbackIcon} size={iconSize} />
        </div>
      )}

      {/* Actual Image */}
      {objectUrl && !hasError && (
        <img
          src={objectUrl}
          alt={alt}
          decoding="async"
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
