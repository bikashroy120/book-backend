import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { publicBaseUrl } from './file-storage';

/**
 * Recognises URLs of files we stored ourselves (Cloudinary account and/or this
 * server's /uploads). Both stay valid after switching STORAGE_DRIVER, so old
 * links keep working.
 */
@Injectable()
export class UploadUrlPolicy {
  private readonly prefixes: string[];

  constructor(config: ConfigService) {
    const cloudName = config.get<string>('CLOUDINARY_CLOUD_NAME')?.trim();
    const base = publicBaseUrl(config);
    this.prefixes = [
      cloudName ? `https://res.cloudinary.com/${cloudName}/` : '',
      base ? `${base}/uploads/` : '',
    ].filter(Boolean);
  }

  isOwnUrl(url: string): boolean {
    return this.prefixes.some((prefix) => url.startsWith(prefix));
  }
}
