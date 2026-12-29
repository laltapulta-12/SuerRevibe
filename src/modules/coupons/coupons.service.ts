import type { Prisma } from '../../generated/prisma/client.js';
import { releaseExpiredOrders } from '../../services/fulfillment.js';
import { AppError } from '../../utils/app-error.js';
import { calculateDiscountMinor } from '../../utils/money.js';
import { normalizeCouponCode } from '../../utils/normalize.js';

export interface PricedCourse {
  id: string;
  title: string;
  priceMinor: number;
}

export interface CouponEvaluationResult {
  couponId: string;
  code: string;
  discountType: 'PERCENTAGE' | 'FIXED';
  discountValue: number;
  eligibleCourseIds: string[];
  eligibleSubtotalMinor: number;
  discountMinor: number;
  subtotalMinor: number;
  totalMinor: number;
  itemDiscounts: Map<string, number>;
}

/**
 * Distributes a total integer paisa discount across eligible items proportionally,
 * placing any rounding remainder on the last eligible item so the sum matches exactly.
 */
function allocateItemDiscounts(
  eligibleCourses: PricedCourse[],
  eligibleSubtotalMinor: number,
  totalDiscountMinor: number,
): Map<string, number> {
  const map = new Map<string, number>();
  if (totalDiscountMinor <= 0 || eligibleSubtotalMinor <= 0 || eligibleCourses.length === 0) {
    return map;
  }

  let allocated = 0;
  for (let i = 0; i < eligibleCourses.length; i++) {
    const course = eligibleCourses[i]!;
    if (i === eligibleCourses.length - 1) {
      map.set(course.id, Math.min(course.priceMinor, totalDiscountMinor - allocated));
    } else {
      const share = Math.min(
        course.priceMinor,
        Math.floor((totalDiscountMinor * course.priceMinor) / eligibleSubtotalMinor),
      );
      map.set(course.id, share);
      allocated += share;
    }
  }
  return map;
}

/**
 * Validates a coupon against a set of courses and computes exact server-side discounts.
 * When `lockRow` is true, acquires a PostgreSQL FOR UPDATE lock on the coupon row so
 * concurrent order creations serialize cleanly around maxUses and maxUsesPerUser.
 */
export async function evaluateCouponInTx(
  db: Prisma.TransactionClient,
  params: {
    code: string;
    userId: string;
    courses: PricedCourse[];
    lockRow: boolean;
  },
): Promise<CouponEvaluationResult> {
  const code = normalizeCouponCode(params.code);
  if (!code) {
    throw new AppError(400, 'INVALID_COUPON', 'Coupon code is required');
  }

  if (params.lockRow) {
    await db.$queryRaw`SELECT id FROM coupons WHERE code = ${code} FOR UPDATE`;
  }

  const coupon = await db.coupon.findUnique({
    where: { code },
    include: { courses: { select: { courseId: true } } },
  });

  if (!coupon) {
    throw new AppError(404, 'COUPON_NOT_FOUND', 'Coupon code not found');
  }
  if (!coupon.isActive) {
    throw new AppError(400, 'COUPON_INACTIVE', 'This coupon is no longer active');
  }

  const now = new Date();
  if (coupon.startsAt && coupon.startsAt > now) {
    throw new AppError(400, 'COUPON_NOT_STARTED', 'This coupon is not active yet');
  }
  if (coupon.expiresAt && coupon.expiresAt <= now) {
    throw new AppError(400, 'COUPON_EXPIRED', 'This coupon has expired');
  }

  const subtotalMinor = params.courses.reduce((sum, c) => sum + c.priceMinor, 0);
  if (subtotalMinor < coupon.minOrderMinor) {
    throw new AppError(
      400,
      'COUPON_MIN_ORDER_NOT_MET',
      `Minimum order amount of ${(coupon.minOrderMinor / 100).toFixed(2)} BDT is required for this coupon`,
    );
  }

  const allowedSet = new Set(coupon.courses.map((c) => c.courseId));
  const eligibleCourses = coupon.appliesToAll
    ? params.courses
    : params.courses.filter((c) => allowedSet.has(c.id));

  if (eligibleCourses.length === 0) {
    throw new AppError(
      400,
      'COUPON_NOT_APPLICABLE',
      'This coupon does not apply to any of the selected courses',
    );
  }

  const eligibleSubtotalMinor = eligibleCourses.reduce((sum, c) => sum + c.priceMinor, 0);
  if (eligibleSubtotalMinor <= 0) {
    throw new AppError(400, 'COUPON_NOT_APPLICABLE', 'Coupons cannot be applied to free courses');
  }

  // Release expired pending holds before counting usage limits.
  if (params.lockRow) {
    await releaseExpiredOrders(db, { couponId: coupon.id });
  }

  if (coupon.maxUses !== null) {
    const totalUsed = await db.couponRedemption.count({
      where: {
        couponId: coupon.id,
        status: { in: ['RESERVED', 'REDEEMED'] },
      },
    });
    if (totalUsed >= coupon.maxUses) {
      throw new AppError(409, 'COUPON_USAGE_LIMIT_REACHED', 'This coupon has reached its usage limit');
    }
  }

  if (coupon.maxUsesPerUser !== null) {
    const userUsed = await db.couponRedemption.count({
      where: {
        couponId: coupon.id,
        userId: params.userId,
        status: { in: ['RESERVED', 'REDEEMED'] },
      },
    });
    if (userUsed >= coupon.maxUsesPerUser) {
      throw new AppError(
        409,
        'COUPON_USER_LIMIT_REACHED',
        'You have already reached the usage limit for this coupon',
      );
    }
  }

  const discountMinor = calculateDiscountMinor({
    eligibleSubtotalMinor,
    discountType: coupon.discountType,
    discountValue: coupon.discountValue,
    maxDiscountMinor: coupon.maxDiscountMinor,
  });

  const itemDiscounts = allocateItemDiscounts(eligibleCourses, eligibleSubtotalMinor, discountMinor);

  return {
    couponId: coupon.id,
    code: coupon.code,
    discountType: coupon.discountType,
    discountValue: coupon.discountValue,
    eligibleCourseIds: eligibleCourses.map((c) => c.id),
    eligibleSubtotalMinor,
    discountMinor,
    subtotalMinor,
    totalMinor: subtotalMinor - discountMinor,
    itemDiscounts,
  };
}
