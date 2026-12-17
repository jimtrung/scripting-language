/// <reference types="vite/client" />

const host = import.meta.env.VITE_IP_ADDRESS || 'localhost';
const backendPort = import.meta.env.VITE_BACKEND_PORT || '3000';
const storagePort = import.meta.env.VITE_STORAGE_PORT || '9000';
const storageBucket = import.meta.env.VITE_STORAGE_BUCKET || 'scripting-language';

const configuredApiBase = (import.meta.env.VITE_API_BASE_URL ?? '').trim();
const configuredStorageBase = (import.meta.env.VITE_STORAGE_PUBLIC_URL ?? '').trim();
const configuredMediaCdnBase = (import.meta.env.VITE_MEDIA_CDN_BASE_URL ?? '').trim();

/**
 * In VPS/production deployments behind Nginx (same-origin reverse proxy),
 * set VITE_API_BASE_URL=/backend and VITE_STORAGE_PUBLIC_URL=/storage.
 * When Cloudflare Media CDN is enabled, set VITE_MEDIA_CDN_BASE_URL=https://media.jimtrung.xyz.
 * Falls back to http://<host>:<port> for local development.
 */
export const API_BASE_URL =
  configuredApiBase === '/'
    ? ''
    : configuredApiBase
      ? configuredApiBase.replace(/\/$/, '')
      : `http://${host}:${backendPort}`;

export const STORAGE_BASE_URL = configuredStorageBase
  ? configuredStorageBase.replace(/\/$/, '')
  : `http://${host}:${storagePort}/${storageBucket}`;

export const MEDIA_CDN_BASE_URL = configuredMediaCdnBase
  ? configuredMediaCdnBase.replace(/\/$/, '')
  : STORAGE_BASE_URL;
