/**
 * Centralized Fee Configuration for Sprinkl
 *
 * 1. Receiver Sending / Transfer Fee (deducted from each claimant's payout):
 *    - NGN Bank Transfers:
 *        <= ₦5,000        -> ₦15 (1,500 kobo)
 *        ₦5,001 - ₦50,000 -> ₦30 (3,000 kobo)
 *        > ₦50,000        -> ₦55 (5,500 kobo)
 *    - VTU Airtime: ₦0
 *    - USDT Crypto:
 *        BEP20 -> $0.10 USDT (100,000 micro-USDT)
 *        TRC20 -> $0.20 USDT (200,000 micro-USDT)
 *
 * 2. Creator Platform Fee (charged to host on giveaway creation):
 *    - Promo (first 3 giveaways): 1.0% (min ₦50 / $0.05 USDT)
 *    - Standard:                  2.0% (min ₦100 / $0.10 USDT)
 *    - Whale (>= ₦1M / $1k USDT): 1.5% (max ₦15,000 / $15 USDT)
 */

export type PayoutCurrency = 'NGN' | 'USDT' | 'AIRTIME';
export type UsdtChain = 'TRC20' | 'BEP20' | null | undefined;

export interface TransferFeeBreakdown {
  grossAmount: number;
  transferFee: number;
  netAmount: number;
}

export interface CreatorFeeResult {
  platformFee: number;
  feeRate: number;
  isPromo: boolean;
  isWhaleTier: boolean;
  minFee: number;
  maxFee: number;
}

/**
 * Calculates the receiver-side sending/transfer fee in smallest currency units
 * (kobo for NGN/AIRTIME, micro-USDT for USDT).
 */
export function calculateTransferFee(
  grossAmountSmallest: number,
  currency: PayoutCurrency,
  chain?: UsdtChain
): TransferFeeBreakdown {
  const gross = Math.max(0, Math.round(grossAmountSmallest));
  let rawFee = 0;

  if (currency === 'NGN') {
    if (gross <= 500_000) {
      // <= ₦5,000 -> ₦15
      rawFee = 1_500;
    } else if (gross <= 5_000_000) {
      // ₦5,001 - ₦50,000 -> ₦30
      rawFee = 3_000;
    } else {
      // > ₦50,000 -> ₦55
      rawFee = 5_500;
    }
  } else if (currency === 'AIRTIME') {
    rawFee = 0;
  } else if (currency === 'USDT') {
    rawFee = chain === 'BEP20' ? 100_000 : 200_000; // $0.10 BEP20 / $0.20 TRC20
  }

  // Hard safety guard: never let netAmount be <= 0
  const transferFee = gross > rawFee ? rawFee : 0;
  const netAmount = gross - transferFee;

  return {
    grossAmount: gross,
    transferFee,
    netAmount,
  };
}

/**
 * Calculates the host's upfront platform fee in smallest currency units.
 */
export function calculateCreatorPlatformFee(
  giftPoolSmallest: number,
  currency: PayoutCurrency,
  pastGiveawaysCount: number
): CreatorFeeResult {
  const isPromo = pastGiveawaysCount < 3;
  let feeRate = isPromo ? 0.01 : 0.02;
  let minFee = 0;
  let maxFee = Infinity;
  let isWhaleTier = false;

  if (currency === 'NGN' || currency === 'AIRTIME') {
    minFee = isPromo ? 5_000 : 10_000; // ₦50 promo floor, ₦100 standard floor
    if (giftPoolSmallest >= 100_000_000) {
      // >= ₦1,000,000
      isWhaleTier = true;
      feeRate = 0.015;
      maxFee = 1_500_000; // Capped at ₦15,000 max
    }
  } else {
    minFee = isPromo ? 50_000 : 100_000; // $0.05 promo floor, $0.10 standard floor
    if (giftPoolSmallest >= 1_000_000_000) {
      // >= $1,000 USDT
      isWhaleTier = true;
      feeRate = 0.015;
      maxFee = 15_000_000; // Capped at $15 USDT max
    }
  }

  let platformFee = Math.round(giftPoolSmallest * feeRate);
  platformFee = Math.max(minFee, platformFee);
  platformFee = Math.min(maxFee, platformFee);

  return {
    platformFee,
    feeRate,
    isPromo,
    isWhaleTier,
    minFee,
    maxFee,
  };
}
