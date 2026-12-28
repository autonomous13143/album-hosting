import { describe, it, expect, afterEach } from 'vitest';
import bcrypt from 'bcryptjs';
import { getRequestOrigin } from './seo';
import { formatVectorLiteral } from './embeddings';

describe('Review hardening regression tests', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('rejects untrusted x-forwarded-host in production when SITE_URL and ALLOWED_HOSTS are unset', () => {
    delete process.env.SITE_URL;
    delete process.env.NEXT_PUBLIC_SITE_URL;
    delete process.env.ALLOWED_HOSTS;
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';

    const headers = new Headers({
      'x-forwarded-host': 'evil.example.com',
      'x-forwarded-proto': 'http',
    });

    expect(getRequestOrigin(headers)).toBe('http://localhost:3000');
  });

  it('allows explicitly allowlisted host with forced https in production', () => {
    delete process.env.SITE_URL;
    delete process.env.NEXT_PUBLIC_SITE_URL;
    process.env.ALLOWED_HOSTS = 'desileaks.in,www.desileaks.in';
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';

    const headers = new Headers({
      'x-forwarded-host': 'desileaks.in',
      'x-forwarded-proto': 'http',
    });

    expect(getRequestOrigin(headers)).toBe('https://desileaks.in');
  });

  it('rejects malformed host headers containing path/userinfo characters', () => {
    delete process.env.SITE_URL;
    delete process.env.NEXT_PUBLIC_SITE_URL;
    (process.env as Record<string, string | undefined>).NODE_ENV = 'development';

    const headers = new Headers({
      host: 'good.com@evil.com/path',
    });

    expect(getRequestOrigin(headers)).toBe('http://localhost:3000');
  });

  it('formats pgvector literals safely and replaces non-finite values with 0', () => {
    expect(formatVectorLiteral([0.5, Number.NaN, Number.POSITIVE_INFINITY, -0.25])).toBe(
      '[0.500000,0,0,-0.250000]'
    );
  });

  it('real bcrypt hash comparison takes full cost (not 1ms invalid-hash shortcut)', async () => {
    const validDummy = bcrypt.hashSync('dummy-timing-check', 10);
    const start = Date.now();
    const match = await bcrypt.compare('wrong-password', validDummy);
    const elapsed = Date.now() - start;

    expect(match).toBe(false);
    expect(elapsed).toBeGreaterThanOrEqual(15);
  });
});
