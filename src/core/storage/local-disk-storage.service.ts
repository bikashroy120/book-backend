import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  type FileStorage,
  type StoredFile,
  publicBaseUrl,
} from './file-storage';

/** Extension comes from the checked MIME type, never from the client's file name. */
const EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    '.docx',
};

/**
 * Saves uploads on this server's disk (UPLOAD_DIR) and serves them from
 * `${PUBLIC_URL}/uploads/...`. On Docker/Coolify mount a persistent volume on
 * the upload directory, or files disappear on every deploy.
 */
@Injectable()
export class LocalDiskStorageService implements FileStorage, OnModuleInit {
  readonly driver = 'local' as const;

  constructor(private readonly config: ConfigService) {}

  getUploadDirectory(): string {
    return resolve(this.config.getOrThrow<string>('UPLOAD_DIR'));
  }

  getPublicUrl(relativePath: string): string {
    const path = relativePath.split('/').map(encodeURIComponent).join('/');
    return `${publicBaseUrl(this.config)}/uploads/${path}`;
  }

  async onModuleInit(): Promise<void> {
    if (process.env.VERCEL) return;
    await mkdir(this.getUploadDirectory(), { recursive: true });
  }

  async upload(
    buffer: Buffer,
    _originalName: string,
    mimeType: string,
  ): Promise<StoredFile> {
    const folder = mimeType.startsWith('image/') ? 'images' : 'files';
    const filename = `${randomUUID()}${EXTENSIONS[mimeType] ?? ''}`;
    const directory = join(this.getUploadDirectory(), folder);
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, filename), buffer, { flag: 'wx' });

    const relativePath = `${folder}/${filename}`;
    return {
      url: this.getPublicUrl(relativePath),
      filename: relativePath,
      size: buffer.length,
      mimeType,
    };
  }
}
