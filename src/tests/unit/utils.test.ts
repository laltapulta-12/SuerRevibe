import { describe, expect, it } from 'vitest';
import { bdtToMinor, calculateDiscountMinor, formatBdt } from '../../utils/money.js';
import {
  extractYouTubeVideoId,
  normalizeCouponCode,
  normalizeEmail,
  normalizeTransactionId,
  slugify,
} from '../../utils/normalize.js';
import {
  isValidStorageKey,
  sanitizeDisplayFilename,
  validateAndBuildKey,
} from '../../services/storage.js';

describe('money helpers', () => {
  it('converts BDT to integer paisa without float drift', () => {
    expect(bdtToMinor(19.99)).toBe(1999);
    expect(bdtToMinor(1500)).toBe(150000);
    expect(formatBdt(135050)).toBe('1350.50');
  });

  it('calculates percentage discount with cap and floor', () => {
    expect(
      calculateDiscountMinor({
        eligibleSubtotalMinor: 150_000,
        discountType: 'PERCENTAGE',
        discountValue: 10,
        maxDiscountMinor: null,
      }),
    ).toBe(15_000);

    expect(
      calculateDiscountMinor({
        eligibleSubtotalMinor: 150_000,
        discountType: 'PERCENTAGE',
        discountValue: 50,
        maxDiscountMinor: 20_000,
      }),
    ).toBe(20_000);
  });

  it('caps fixed discount at eligible subtotal', () => {
    expect(
      calculateDiscountMinor({
        eligibleSubtotalMinor: 10_000,
        discountType: 'FIXED',
        discountValue: 50_000,
        maxDiscountMinor: null,
      }),
    ).toBe(10_000);
  });
});

describe('normalize helpers', () => {
  it('normalizes emails, coupons, transaction IDs, and slugs', () => {
    expect(normalizeEmail('  Student@DIU.Edu.BD ')).toBe('student@diu.edu.bd');
    expect(normalizeCouponCode(' welcome10 ')).toBe('WELCOME10');
    expect(normalizeTransactionId(' trx9988ab ')).toBe('TRX9988AB');
    expect(slugify('Structured Programming (DIU CSE)')).toBe('structured-programming-diu-cse');
  });

  it('extracts valid 11-char YouTube video IDs from URLs and rejects invalid ones', () => {
    expect(extractYouTubeVideoId('dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(extractYouTubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s')).toBe(
      'dQw4w9WgXcQ',
    );
    expect(extractYouTubeVideoId('https://youtu.be/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(extractYouTubeVideoId('https://www.youtube.com/embed/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(extractYouTubeVideoId('https://evil.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(extractYouTubeVideoId('not-a-valid-id')).toBeNull();
  });
});

describe('storage helpers', () => {
  it('sanitizes filenames and validates storage keys', () => {
    expect(sanitizeDisplayFilename('../../etc/passwd')).toBe('passwd');
    const { storageKey } = validateAndBuildKey('submissions', 'application/pdf', 1024, 5_000_000);
    expect(isValidStorageKey(storageKey)).toBe(true);
    expect(isValidStorageKey('submissions/../secret.pdf')).toBe(false);
    expect(() => validateAndBuildKey('payments', 'application/x-msdownload', 100, 5_000_000)).toThrow(
      /not allowed/,
    );
    expect(() => validateAndBuildKey('submissions', 'application/pdf', 10_000_000, 5_000_000)).toThrow(
      /exceeds/,
    );
  });
});
