/**
 * Monetary helpers. All amounts are persisted in integer paisa (100 paisa = 1 BDT).
 * API responses include both `*Minor` (integer paisa) and display BDT string/number where helpful.
 */

export function bdtToMinor(bdt: number): number {
  if (!Number.isFinite(bdt) || bdt < 0) {
    throw new Error('Monetary amount must be a non-negative finite number');
  }
  return Math.round(bdt * 100);
}

export function minorToBdt(minor: number): number {
  return minor / 100;
}

export function formatBdt(minor: number): string {
  return (minor / 100).toFixed(2);
}

/**
 * Calculates integer paisa discount for a given subtotal.
 * For PERCENTAGE: rounds to nearest paisa, capped by maxDiscountMinor if set, and never exceeds subtotalMinor.
 * For FIXED: capped by subtotalMinor.
 */
export function calculateDiscountMinor(params: {
  eligibleSubtotalMinor: number;
  discountType: 'PERCENTAGE' | 'FIXED';
  discountValue: number;
  maxDiscountMinor: number | null;
}): number {
  const { eligibleSubtotalMinor, discountType, discountValue, maxDiscountMinor } = params;
  if (eligibleSubtotalMinor <= 0) return 0;

  let rawDiscount: number;
  if (discountType === 'PERCENTAGE') {
    rawDiscount = Math.round((eligibleSubtotalMinor * discountValue) / 100);
  } else {
    rawDiscount = discountValue;
  }

  if (maxDiscountMinor !== null && maxDiscountMinor > 0) {
    rawDiscount = Math.min(rawDiscount, maxDiscountMinor);
  }

  return Math.min(Math.max(0, rawDiscount), eligibleSubtotalMinor);
}
