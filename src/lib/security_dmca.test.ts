import { describe, it, expect } from 'vitest';
import {
  isCompletedDmcaStatus,
  isRejectedDmcaStatus,
  isPendingDmcaStatus,
  getNormalizedDmcaStatus,
} from './dmca';
import { checkRateLimit } from './ratelimit';

describe('DMCA Categorization & Normalization', () => {
  it('correctly maps all completed and takedown executed statuses', () => {
    expect(isCompletedDmcaStatus('completed')).toBe(true);
    expect(isCompletedDmcaStatus('takedown_complete')).toBe(true);
    expect(isCompletedDmcaStatus('closed')).toBe(true);
    expect(getNormalizedDmcaStatus('completed')).toBe('completed');
    expect(getNormalizedDmcaStatus('takedown_complete')).toBe('completed');
    expect(getNormalizedDmcaStatus('closed')).toBe('completed');
  });

  it('correctly maps all rejected and dismissed statuses', () => {
    expect(isRejectedDmcaStatus('rejected')).toBe(true);
    expect(isRejectedDmcaStatus('dismissed')).toBe(true);
    expect(getNormalizedDmcaStatus('rejected')).toBe('rejected');
    expect(getNormalizedDmcaStatus('dismissed')).toBe('rejected');
  });

  it('correctly maps pending, received, frozen, in_review, and other statuses to pending', () => {
    expect(isPendingDmcaStatus('pending')).toBe(true);
    expect(isPendingDmcaStatus('received')).toBe(true);
    expect(isPendingDmcaStatus('in_review')).toBe(true);
    expect(isPendingDmcaStatus('frozen')).toBe(true);
    expect(isPendingDmcaStatus('counter_notice_pending')).toBe(true);

    expect(getNormalizedDmcaStatus('pending')).toBe('pending');
    expect(getNormalizedDmcaStatus('received')).toBe('pending');
    expect(getNormalizedDmcaStatus('in_review')).toBe('pending');
    expect(getNormalizedDmcaStatus('frozen')).toBe('pending');
    expect(getNormalizedDmcaStatus('counter_notice_pending')).toBe('pending');
    expect(getNormalizedDmcaStatus('')).toBe('pending');
  });

  it('guarantees mutually exclusive and collectively exhaustive classification', () => {
    const statuses = [
      'pending',
      'completed',
      'rejected',
      'received',
      'frozen',
      'in_review',
      'takedown_complete',
      'counter_notice_pending',
      'closed',
      'dismissed',
      'unknown_status',
    ];

    for (const status of statuses) {
      const isPending = isPendingDmcaStatus(status);
      const isCompleted = isCompletedDmcaStatus(status);
      const isRejected = isRejectedDmcaStatus(status);

      // Exactly one must be true
      const trueCount = [isPending, isCompleted, isRejected].filter(Boolean).length;
      expect(trueCount).toBe(1);

      const normalized = getNormalizedDmcaStatus(status);
      expect(['pending', 'completed', 'rejected']).toContain(normalized);
    }
  });
});

describe('Rate Limiter & Anti-Scraper Shield', () => {
  it('allows normal browsing requests within window', () => {
    const req = new Request('http://localhost/api/albums', {
      headers: {
        'x-forwarded-for': '198.51.100.1',
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0',
      },
    });

    const res = checkRateLimit(req, 'api');
    expect(res.success).toBe(true);
    expect(res.remaining).toBeLessThan(res.limit);
  });

  it('blocks disallowed automated scraper bots on sensitive endpoints', () => {
    const scraperReq = new Request('http://localhost/api/auth/login', {
      headers: {
        'x-forwarded-for': '198.51.100.2',
        'user-agent': 'Scrapy/2.11.0 (+https://scrapy.org)',
      },
    });

    const res = checkRateLimit(scraperReq, 'auth');
    expect(res.success).toBe(false);
    expect(res.isBot).toBe(true);
  });

  it('enforces limit when threshold is exceeded', () => {
    const testIp = '203.0.113.42';
    // 'auth' limit is 15 requests/min
    for (let i = 0; i < 15; i++) {
      const req = new Request('http://localhost/api/auth/login', {
        headers: { 'x-forwarded-for': testIp },
      });
      const check = checkRateLimit(req, 'auth');
      expect(check.success).toBe(true);
    }

    // 16th request should fail with rate limit
    const overLimitReq = new Request('http://localhost/api/auth/login', {
      headers: { 'x-forwarded-for': testIp },
    });
    const result = checkRateLimit(overLimitReq, 'auth');
    expect(result.success).toBe(false);
    expect(result.remaining).toBe(0);
  });
});
