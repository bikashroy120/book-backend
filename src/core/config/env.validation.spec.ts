import 'reflect-metadata';
import { validate } from './env.validation';

describe('environment validation', () => {
  const originalVercel = process.env.VERCEL;

  afterEach(() => {
    if (originalVercel === undefined) {
      delete process.env.VERCEL;
    } else {
      process.env.VERCEL = originalVercel;
    }
  });

  it('uses a writable upload directory on Vercel', () => {
    process.env.VERCEL = '1';

    const config = validate({
      DATABASE_URL: 'postgresql://localhost/test',
      FRONTEND_URL: 'https://example.com',
      ACCESS_TOKEN_SECRET: 'test-access-secret',
      REFRESH_TOKEN_SECRET: 'test-refresh-secret',
      MAIL_FROM: 'noreply@example.com',
      CLOUDINARY_CLOUD_NAME: 'test-cloud',
      CLOUDINARY_API_KEY: 'test-key',
      CLOUDINARY_API_SECRET: 'test-secret',
    });

    expect(config.UPLOAD_DIR).toBe('/tmp/uploads');
  });

  const base = {
    DATABASE_URL: 'postgresql://localhost/test',
    FRONTEND_URL: 'https://example.com',
    ACCESS_TOKEN_SECRET: 'test-access-secret',
    REFRESH_TOKEN_SECRET: 'test-refresh-secret',
    MAIL_FROM: 'noreply@example.com',
  };

  it('needs Cloudinary keys with the default storage driver', () => {
    expect(() => validate(base)).toThrow(/CLOUDINARY_CLOUD_NAME/);
  });

  it('needs PUBLIC_URL but no Cloudinary keys for local storage', () => {
    expect(() => validate({ ...base, STORAGE_DRIVER: 'local' })).toThrow(
      /PUBLIC_URL/,
    );
    const config = validate({
      ...base,
      STORAGE_DRIVER: 'local',
      PUBLIC_URL: 'https://api.example.com',
    });
    expect(config.STORAGE_DRIVER).toBe('local');
  });

  it('rejects an unknown storage driver', () => {
    expect(() =>
      validate({
        ...base,
        STORAGE_DRIVER: 's3',
        PUBLIC_URL: 'https://a.example.com',
      }),
    ).toThrow(/STORAGE_DRIVER/);
  });
});
