import { ConfigService } from '@nestjs/config';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { storageDriver } from './file-storage';
import { LocalDiskStorageService } from './local-disk-storage.service';
import { UploadUrlPolicy } from './upload-url-policy.service';

describe('LocalDiskStorageService', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'uploads-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('saves the file under a random name and returns an absolute URL', async () => {
    const service = new LocalDiskStorageService(
      new ConfigService({
        UPLOAD_DIR: dir,
        PUBLIC_URL: 'https://api.example.com/',
      }),
    );
    const buffer = Buffer.from('fake-png');

    const stored = await service.upload(buffer, '../../evil.html', 'image/png');

    expect(stored.url).toMatch(
      /^https:\/\/api\.example\.com\/uploads\/images\/[0-9a-f-]{36}\.png$/,
    );
    expect(stored.filename).toMatch(/^images\/[0-9a-f-]{36}\.png$/);
    expect(stored.size).toBe(buffer.length);
    // The client's file name never decides the path or extension.
    expect(await readFile(join(dir, stored.filename), 'utf8')).toBe('fake-png');
  });

  it('keeps documents in the files folder', async () => {
    const service = new LocalDiskStorageService(
      new ConfigService({
        UPLOAD_DIR: dir,
        PUBLIC_URL: 'http://localhost:7000',
      }),
    );
    const stored = await service.upload(
      Buffer.from('%PDF'),
      'book.pdf',
      'application/pdf',
    );
    expect(stored.url).toMatch(
      /^http:\/\/localhost:7000\/uploads\/files\/[0-9a-f-]{36}\.pdf$/,
    );
  });
});

describe('storage selection', () => {
  it('defaults to Cloudinary and accepts "local"', () => {
    expect(storageDriver(new ConfigService({}))).toBe('cloudinary');
    expect(storageDriver(new ConfigService({ STORAGE_DRIVER: 'LOCAL' }))).toBe(
      'local',
    );
  });

  it('recognises files from both Cloudinary and this server', () => {
    const policy = new UploadUrlPolicy(
      new ConfigService({
        CLOUDINARY_CLOUD_NAME: 'demo',
        PUBLIC_URL: 'https://api.example.com',
      }),
    );
    expect(
      policy.isOwnUrl('https://res.cloudinary.com/demo/image/upload/a.png'),
    ).toBe(true);
    expect(
      policy.isOwnUrl('https://api.example.com/uploads/images/a.png'),
    ).toBe(true);
    expect(policy.isOwnUrl('https://evil.example.com/uploads/a.png')).toBe(
      false,
    );
    expect(
      policy.isOwnUrl('https://res.cloudinary.com/other/image/upload/a.png'),
    ).toBe(false);
  });
});
