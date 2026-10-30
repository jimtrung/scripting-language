/// <reference types="vite/client" />

const host = import.meta.env.VITE_IP_ADDRESS || '127.0.0.1';
const backendPort = import.meta.env.VITE_BACKEND_PORT || '5255';
const minioPort = import.meta.env.VITE_MINIO_PORT || '9000';

export const API_BASE_URL = `http://${host}:${backendPort}`;
export const MINIO_BASE_URL = `http://${host}:${minioPort}/musicstream`;
