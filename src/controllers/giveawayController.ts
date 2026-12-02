import { Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import Giveaway from '../models/Giveaway';
import Claim from '../models/Claim';
import User from '../models/User';
import Admin from '../models/Admin';
import LedgerService from '../services/ledgerService';
import WalletAccount from '../models/WalletAccount';
import { AuthRequest } from '../middleware/auth';

const tierInputSchema = z.object({
  label: z.string().trim().min(1).max(60).optional(),
  slots: z.number().int().min(1),
  amount: z.number().positive(),
});

const createGiveawaySchema = z.object({
  title: z.string().min(3).max(120),
  description: z.string().max(2000).optional(),
  coverImageUrl: z.string().optional(),
  currency: z.enum(['NGN', 'USDT', 'AIRTIME']),
  chain: z.enum(['TRC20', 'BEP20']).optional(),
  payoutMode: z.enum(['fixed', 'tiered']).optional().default('fixed'),
  tiers: z.array(tierInputSchema).min(1).max(10).optional(),
  amountPerRecipient: z.number().positive().optional(),
  totalSlots: z.number().int().min(1).optional(),
  startsAt: z.string().nullable().optional(),
  expiresAt: z.string().nullable().optional(),
  settings: z
    .object({
      restrictFirstTimeClaimantsOnly: z.boolean().default(false),
      requirePhoneOtp: z.boolean().default(false),
      successMessage: z.string().max(300).optional(),
    })
    .optional(),
});

const formatOrdinal = (n: number): string => {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
};

const defaultTierLabel = (startRank: number, endRank: number): string => {
  if (startRank === endRank) return `${formatOrdinal(startRank)} Place`;
  return `${formatOrdinal(startRank)}–${formatOrdinal(endRank)} Place`;
};

export const createGiveaway = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const data = createGiveawaySchema.parse(req.body);
    const userId = req.user!._id;

    // Validate optional scheduled start time
    let parsedStartsAt: Date | null = null;
    if (data.startsAt) {
      const dt = new Date(data.startsAt);
      if (isNaN(dt.getTime())) {
        await session.abortTransaction();
        return res.status(400).json({ error: 'Invalid scheduled start date/time.' });
      }
      // Allow scheduling at least 30 seconds in the future (or treat past dates as invalid)
      if (dt.getTime() <= Date.now() + 30_000) {
        await session.abortTransaction();
        return res.status(400).json({
          error: 'Scheduled start time must be in the future (at least 1 minute from now).',
        });
      }
      parsedStartsAt = dt;
    }

    const parsedExpiresAt = data.expiresAt ? new Date(data.expiresAt) : null;
    if (parsedExpiresAt && isNaN(parsedExpiresAt.getTime())) {
      await session.abortTransaction();
      return res.status(400).json({ error: 'Invalid expiry date/time.' });
    }
    if (parsedStartsAt && parsedExpiresAt && parsedExpiresAt <= parsedStartsAt) {
      await session.abortTransaction();
      return res.status(400).json({ error: 'Expiry time must be after the scheduled start time.' });
    }

    const isAdmin = Boolean(req.admin);
    const ngnMin = isAdmin ? 100 : 300;
    const usdtMin = isAdmin ? 0.1 : 0.2;
    const factor = data.currency === 'USDT' ? 1000000 : 100;

    const validateMinAmount = (amt: number): string | null => {
      if (data.currency === 'AIRTIME' && amt < 50) {
        return 'Minimum airtime payout per recipient is ₦50.';
      }
      if (data.currency === 'NGN' && amt < ngnMin) {
        return isAdmin
          ? 'Minimum payout per winner is ₦100 NGN (admin mode).'
          : 'Minimum payout per winner is ₦300 NGN.';
      }
      if (data.currency === 'USDT' && amt < usdtMin) {
        return isAdmin
          ? 'Minimum payout per winner is $0.10 USDT (admin mode).'
          : 'Minimum payout per winner is $0.20 USDT to cover blockchain transfer gas.';
      }
      return null;
    };

    const payoutMode: 'fixed' | 'tiered' = data.payoutMode === 'tiered' ? 'tiered' : 'fixed';
    let totalSlots = 0;
    let giftPoolSmallest = 0;
    let amountPerRecipientSmallest = 0;
    let normalizedTiers: Array<{
      label: string;
      startRank: number;
      endRank: number;
      slots: number;
      amount: number;
    }> = [];

    if (payoutMode === 'tiered') {
      if (!data.tiers || data.tiers.length === 0) {
        await session.abortTransaction();
        return res.status(400).json({ error: 'Please add at least one prize tier.' });
      }

      let cursorRank = 1;
      for (const tier of data.tiers) {
        const minErr = validateMinAmount(tier.amount);
        if (minErr) {
          await session.abortTransaction();
          return res.status(400).json({ error: minErr });
        }

        const amountSmallest = Math.round(tier.amount * factor);
        const startRank = cursorRank;
        const endRank = cursorRank + tier.slots - 1;
        cursorRank = endRank + 1;

        normalizedTiers.push({
          label: tier.label?.trim() || defaultTierLabel(startRank, endRank),
          startRank,
          endRank,
          slots: tier.slots,
          amount: amountSmallest,
        });

        totalSlots += tier.slots;
        giftPoolSmallest += amountSmallest * tier.slots;
      }

      // Store the top tier amount in amountPerRecipient for summary display compatibility
      amountPerRecipientSmallest = normalizedTiers[0].amount;
    } else {
      if (!data.amountPerRecipient || data.amountPerRecipient <= 0) {
        await session.abortTransaction();
        return res.status(400).json({ error: 'Please enter a valid amount per recipient.' });
      }
      if (!data.totalSlots || data.totalSlots < 1) {
        await session.abortTransaction();
        return res.status(400).json({ error: 'Please enter at least 1 winner slot.' });
      }

      const minErr = validateMinAmount(data.amountPerRecipient);
      if (minErr) {
        await session.abortTransaction();
        return res.status(400).json({ error: minErr });
      }

      amountPerRecipientSmallest = Math.round(data.amountPerRecipient * factor);
      totalSlots = data.totalSlots;
      giftPoolSmallest = amountPerRecipientSmallest * totalSlots;
    }

    // B. Platform Fee & Whale Tier Logic
    // - New Creator Privilege: First 3 giveaways charged only 2.5% (floor: ₦150 / $0.15 USDT)
    // - Standard: 5.0% (floor: ₦300 / $0.25 USDT)
    // - Whale Tier: >= ₦1,000,000 ($1,000 USDT) drops fee to 3.0%, capped at ₦35,000 ($35 USDT max)
    const pastGiveawaysCount = await Giveaway.countDocuments({
      host: userId,
      status: { $ne: 'cancelled' },
    }).session(session);
    const isPromo = pastGiveawaysCount < 3;
    let feeRate = isPromo ? 0.025 : 0.05;
    let minFee = 0;
    let maxFee = Infinity;
    let isWhaleTier = false;

    if (data.currency === 'NGN' || data.currency === 'AIRTIME') {
      minFee = isPromo ? 15000 : 30000; // ₦150 promo floor, ₦300 standard floor
      if (giftPoolSmallest >= 100000000) { // >= ₦1,000,000
        isWhaleTier = true;
        feeRate = 0.03;
        maxFee = 3500000; // Capped at ₦35,000 max
      }
    } else {
      minFee = isPromo ? 150000 : 250000; // $0.15 promo floor, $0.25 standard floor (0.25 USDT)
      if (giftPoolSmallest >= 1000000000) { // >= $1,000 USDT
        isWhaleTier = true;
        feeRate = 0.03;
        maxFee = 35000000; // Capped at $35 USDT max
      }
    }

    let platformFee = Math.round(giftPoolSmallest * feeRate);
    platformFee = Math.max(minFee, platformFee);
    platformFee = Math.min(maxFee, platformFee);
    const totalRequired = giftPoolSmallest + platformFee;

    // Payout / Payment Threshold Compliance Check (default: ₦500,000 / $500 USDT)
    const hostUser = (await User.findById(userId).session(session)) || (await Admin.findById(userId).session(session));
    const hostThreshold = hostUser?.kyc?.payoutReviewThreshold || 50000000;
    const isExceeded = (data.currency === 'NGN' || data.currency === 'AIRTIME')
      ? giftPoolSmallest > hostThreshold
      : giftPoolSmallest > 500000000; // $500 USDT

    if (!isAdmin && isExceeded) {
      await session.abortTransaction();
      const limitFormatted = (data.currency === 'NGN' || data.currency === 'AIRTIME')
        ? `₦${(hostThreshold / 100).toLocaleString()}`
        : '$500 USDT';
      const attemptedFormatted = (data.currency === 'NGN' || data.currency === 'AIRTIME')
        ? `₦${(giftPoolSmallest / 100).toLocaleString()}`
        : `$${(giftPoolSmallest / 1000000).toLocaleString()} USDT`;
      return res.status(403).json({
        error: `Your giveaway payout (${attemptedFormatted}) exceeds your Payment Threshold limit of ${limitFormatted}. Please submit a Payment Threshold increase request to proceed.`,
        code: 'PAYMENT_THRESHOLD_EXCEEDED',
        currentThreshold: hostThreshold,
        attemptedPayout: giftPoolSmallest,
        currency: data.currency,
      });
    }

    // Check host's available balance (Airtime is funded directly from host's NGN wallet)
    const walletCurrency = data.currency === 'AIRTIME' ? 'NGN' : data.currency;
    const wallet = await LedgerService.getOrCreateWallet(userId, walletCurrency, session);
    if (wallet.available < totalRequired) {
      await session.abortTransaction();
      const factor = walletCurrency === 'NGN' ? 100 : 1000000;
      const totalReqFormatted = (totalRequired / factor).toLocaleString();
      const availFormatted = (wallet.available / factor).toLocaleString();
      const prefix = wallet.available <= 0
        ? `Your ${walletCurrency} wallet has no funds. Please fund your ${walletCurrency} wallet first before creating a giveaway.`
        : `Insufficient ${walletCurrency} balance. Please fund your ${walletCurrency} wallet first to launch this giveaway.`;
      return res.status(400).json({
        error: `${prefix} Total required: ${totalReqFormatted} ${walletCurrency} (Prize pool: ${(giftPoolSmallest / factor).toLocaleString()} + Fee: ${(platformFee / factor).toLocaleString()}), Available: ${availFormatted} ${walletCurrency}.`,
        code: 'INSUFFICIENT_BALANCE',
        required: totalRequired / factor,
        available: wallet.available / factor,
        currency: walletCurrency,
      });
    }

    const slug = nanoid(10);
    const giveawayIdPlaceholder = new mongoose.Types.ObjectId();

    // 1. Reserve exact gift pool for claimant payouts
    await LedgerService.reserveForGiveaway(
      {
        userId,
        currency: walletCurrency,
        amount: giftPoolSmallest,
        giveawayId: giveawayIdPlaceholder,
      },
      session
    );

    // 2. Collect platform fee from available balance
    if (platformFee > 0) {
      await LedgerService.deductPlatformFee(
        {
          userId,
          currency: walletCurrency,
          amount: platformFee,
          giveawayId: giveawayIdPlaceholder,
        },
        session
      );
    }

    const giveaway = new Giveaway({
      _id: giveawayIdPlaceholder,
      host: userId,
      title: data.title,
      description: data.description || '',
      coverImageUrl: data.coverImageUrl || '',
      slug,
      currency: data.currency,
      chain: data.currency === 'USDT' ? (data.chain || 'TRC20') : null,
      payoutMode,
      tiers: payoutMode === 'tiered' ? normalizedTiers : [],
      amountPerRecipient: amountPerRecipientSmallest,
      totalSlots,
      nextRank: 1,
      freedSlots: [],
      totalReservedAmount: giftPoolSmallest,
      platformFee,
      status: 'active',
      startsAt: parsedStartsAt,
      expiresAt: parsedExpiresAt,
      settings: {
        ...(data.settings || {}),
        // Only super admins can enforce platform-wide first-time claimant restriction
        restrictFirstTimeClaimantsOnly: isAdmin ? Boolean(data.settings?.restrictFirstTimeClaimantsOnly) : false,
      },
    });

    await giveaway.save({ session });

    await session.commitTransaction();

    return res.status(201).json({
      message: parsedStartsAt
        ? 'Scheduled giveaway created successfully'
        : 'Giveaway created successfully',
      giveaway: {
        id: giveaway._id,
        slug: giveaway.slug,
        title: giveaway.title,
        currency: giveaway.currency,
        chain: giveaway.chain,
        payoutMode: giveaway.payoutMode,
        tiers: giveaway.tiers,
        amountPerRecipient: amountPerRecipientSmallest / factor,
        totalSlots: giveaway.totalSlots,
        totalReservedAmount: giveaway.totalReservedAmount,
        platformFee: giveaway.platformFee,
        feeRatePercent: feeRate * 100,
        isPromo,
        isWhaleTier,
        status: giveaway.status,
        startsAt: giveaway.startsAt,
        isScheduled: Boolean(giveaway.startsAt && giveaway.startsAt > new Date()),
        publicUrl: `${process.env.DOMAIN || 'https://sprinkl.biz'}/g/${giveaway.slug}`,
      },
    });
  } catch (err: any) {
    await session.abortTransaction();
    if (err.name === 'ZodError') {
      return res.status(400).json({ error: err.errors[0].message });
    }
    next(err);
  } finally {
    session.endSession();
  }
};

export const getHostGiveaways = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const giveaways = await Giveaway.find({ host: req.user!._id }).sort({ createdAt: -1 });
    return res.json({ giveaways });
  } catch (err) {
    next(err);
  }
};

export const getHostGiveawayById = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const giveaway = await Giveaway.findOne({
      _id: req.params.id,
      host: req.user!._id,
    });

    if (!giveaway) {
      return res.status(404).json({ error: 'Giveaway not found' });
    }

    const claims = await Claim.find({ giveaway: giveaway._id })
      .sort({ createdAt: -1 })
      .limit(100);

    // Calculate actual distributed amount strictly from successfully paid claims (works for both fixed & tiered)
    const paidAgg = await Claim.aggregate([
      { $match: { giveaway: giveaway._id, status: 'paid' } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]);
    const actualDistributed = paidAgg[0]?.total || 0;

    if (!giveaway.stats) {
      giveaway.stats = { totalDistributed: actualDistributed, failedClaimAttempts: 0 };
    } else {
      giveaway.stats.totalDistributed = actualDistributed;
    }

    // Persist corrected totalDistributed if it differed
    await Giveaway.findByIdAndUpdate(giveaway._id, {
      'stats.totalDistributed': actualDistributed,
    });

    return res.json({ giveaway, claims });
  } catch (err) {
    next(err);
  }
};

export const cancelGiveaway = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const giveaway = await Giveaway.findOne({
      _id: req.params.id,
      host: req.user!._id,
      status: { $in: ['active', 'paused'] },
    }).session(session);

    if (!giveaway) {
      await session.abortTransaction();
      return res.status(404).json({ error: 'Active giveaway not found' });
    }

    giveaway.status = 'cancelled';
    giveaway.fundsReleased = false;
    await giveaway.save({ session });

    await session.commitTransaction();

    return res.json({
      message: 'Giveaway cancelled. You can now transfer unspent funds to your main wallet.',
      giveaway,
    });
  } catch (err) {
    await session.abortTransaction();
    next(err);
  } finally {
    session.endSession();
  }
};

export const transferGiveawayFundsToMainWallet = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const giveaway = await Giveaway.findOne({
      _id: req.params.id,
      host: req.user!._id,
    }).session(session);

    if (!giveaway) {
      await session.abortTransaction();
      return res.status(404).json({ error: 'Giveaway not found' });
    }

    if (giveaway.status !== 'cancelled') {
      await session.abortTransaction();
      return res.status(400).json({ error: 'Transfer to main wallet is only allowed after a claim is cancelled.' });
    }

    if (giveaway.fundsReleased) {
      await session.abortTransaction();
      return res.status(400).json({ error: 'Unspent funds for this cancelled giveaway have already been transferred.' });
    }

    // Sum actual disbursed amount from paid claims (accurate for both fixed and tiered giveaways)
    const paidAgg = await Claim.aggregate([
      { $match: { giveaway: giveaway._id, status: 'paid' } },
      { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } },
    ]).session(session);

    const amountDisbursed = paidAgg[0]?.total || 0;
    const paidClaimsCount = paidAgg[0]?.count || 0;
    const theoreticalUnspent = Math.max(0, giveaway.totalReservedAmount - amountDisbursed);

    const walletCurrency = giveaway.currency === 'AIRTIME' ? 'NGN' : giveaway.currency;
    const wallet = await WalletAccount.findOne({
      user: req.user!._id,
      currency: walletCurrency,
    }).session(session);

    const actualReserved = wallet?.reserved ?? 0;
    const unspentAmount = Math.min(theoreticalUnspent, actualReserved);

    if (unspentAmount > 0) {
      const unclaimedSlots = Math.max(0, giveaway.totalSlots - paidClaimsCount);
      await LedgerService.releaseReservedFunds(
        {
          userId: req.user!._id,
          currency: walletCurrency,
          amount: unspentAmount,
          giveawayId: giveaway._id,
          status: 'cancelled',
          note: `Cancelled Giveaway "${giveaway.title}": ${unclaimedSlots} unclaimed slot(s) transferred to main wallet`,
        },
        session
      );
    }

    giveaway.fundsReleased = true;
    await giveaway.save({ session });

    await session.commitTransaction();

    const formattedAmount =
      giveaway.currency === 'USDT'
        ? `${(unspentAmount / 1000000).toLocaleString()} USDT`
        : `₦${(unspentAmount / 100).toLocaleString()}`;

    return res.json({
      message: `Successfully transferred ${formattedAmount} back to your main wallet!`,
      giveaway,
      refundedAmount: unspentAmount,
    });
  } catch (err) {
    await session.abortTransaction();
    next(err);
  } finally {
    session.endSession();
  }
};
