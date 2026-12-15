import { ConfigService } from '@nestjs/config';

/** A file saved by the active storage driver. */
export type StoredFile = {
  url: string;
  filename: string;
  size: number;
  mimeType: string;
};

/** Where uploads go; chosen with STORAGE_DRIVER (default: cloudinary). */
export interface FileStorage {
  readonly driver: StorageDriver;
  upload(
    buffer: Buffer,
    originalName: string,
    mimeType: string,
  ): Promise<StoredFile>;
}

export const FILE_STORAGE = Symbol('FILE_STORAGE');

export const STORAGE_DRIVERS = ['cloudinary', 'local'] as const;
export type StorageDriver = (typeof STORAGE_DRIVERS)[number];

export function storageDriver(config: ConfigService): StorageDriver {
  const value = (config.get<string>('STORAGE_DRIVER') || 'cloudinary')
    .trim()
    .toLowerCase();
  return value === 'local' ? 'local' : 'cloudinary';
}

/** Public base for files on this server's disk, e.g. https://api.example.com */
export function publicBaseUrl(config: ConfigService): string {
  return (config.get<string>('PUBLIC_URL') || '').trim().replace(/\/+$/, '');
}
