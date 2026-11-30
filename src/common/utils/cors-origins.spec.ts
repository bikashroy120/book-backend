import { corsOrigins } from './cors-origins';

describe('corsOrigins', () => {
  it('combines the primary frontend URL and trimmed additional origins', () => {
    expect(
      corsOrigins(
        'https://hosonta-prokashon.vercel.app/',
        'http://localhost:3001, https://preview.example.com/path',
      ),
    ).toEqual([
      'https://hosonta-prokashon.vercel.app',
      'http://localhost:3001',
      'https://preview.example.com',
    ]);
  });

  it('rejects invalid and non-web origins', () => {
    expect(() => corsOrigins('http://localhost:3001', 'not-an-origin')).toThrow(
      'Invalid CORS origin',
    );
    expect(() => corsOrigins('http://localhost:3001', 'file:///tmp')).toThrow(
      'Invalid CORS origin protocol',
    );
  });
});
