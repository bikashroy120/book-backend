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
});
