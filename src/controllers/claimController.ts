import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import Giveaway, { IGiveaway } from '../models/Giveaway';
import Claim from '../models/Claim';
import WaitlistEntry from '../models/WaitlistEntry';
import User from '../models/User';
import Admin from '../models/Admin';
import flutterwaveService from '../services/flutterwaveService';
import cryptoService from '../services/cryptoService';
import PayoutWorker from '../jobs/payoutWorker';
import { getClientIp, isLocalOrPrivateIp } from '../utils/ipHelper';

export { getClientIp, isLocalOrPrivateIp };

const claimSchema = z.object({
  claimantName: z.string().optional(),
  claimantEmail: z.string().email().optional().or(z.literal('')),
  claimantPhone: z.string().optional(),
  bankCode: z.string().optional(),
  bankName: z.string().optional(),
  accountNumber: z.string().optional(),
  resolvedAccountName: z.string().optional(),
  chain: z.enum(['TRC20', 'BEP20']).optional(),
  walletAddress: z.string().optional(),
  deviceFingerprint: z.string().optional(),
  phoneNumber: z.string().optional(),
  network: z.string().optional(),
});

export const detectCarrier = (phone: string): 'MTN' | 'AIRTEL' | 'GLO' | '9MOBILE' | null => {
  const prefix = phone.slice(0, 4);
  const mtnPrefixes = ['0803', '0806', '0703', '0706', '0813', '0816', '0810', '0814', '0903', '0906', '0913', '0916'];
  const airtelPrefixes = ['0802', '0808', '0708', '0812', '0701', '0902', '0901', '0904', '0907', '0912'];
  const gloPrefixes = ['0805', '0807', '0705', '0815', '0811', '0905', '0915'];
  const nineMobilePrefixes = ['0809', '0817', '0818', '0909', '0908'];

  if (mtnPrefixes.includes(prefix)) return 'MTN';
  if (airtelPrefixes.includes(prefix)) return 'AIRTEL';
  if (gloPrefixes.includes(prefix)) return 'GLO';
  if (nineMobilePrefixes.includes(prefix)) return '9MOBILE';
  return null;
};

export const getPublicGiveaway = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const giveaway = await Giveaway.findOne({ slug: req.params.slug });

    if (!giveaway) {
      return res.status(404).json({ error: 'Giveaway not found' });
    }

    let hostName = 'Sprinkl Host';
    const hostDoc = (await User.findById(giveaway.host).select('fullName email')) || (await Admin.findById(giveaway.host).select('fullName email'));
    if (hostDoc?.fullName) {
      hostName = hostDoc.fullName;
    }

    if (giveaway.expiresAt && new Date() > new Date(giveaway.expiresAt)) {
      if (giveaway.status !== 'completed' && giveaway.status !== 'cancelled') {
        giveaway.status = 'expired';
        await giveaway.save();
      }
    }

    const now = new Date();
    const isScheduled = Boolean(giveaway.startsAt && new Date(giveaway.startsAt) > now);
    const isFullyClaimed =
      giveaway.status === 'completed' || giveaway.slotsClaimed >= giveaway.totalSlots;

    // Determine next available prize amount for tiered giveaways (without exposing raw queue internals)
    let nextPrizeAmount = giveaway.amountPerRecipient;
    let nextTierLabel: string | undefined = undefined;
    if (giveaway.payoutMode === 'tiered' && giveaway.tiers && giveaway.tiers.length > 0) {
      if (giveaway.freedSlots && giveaway.freedSlots.length > 0) {
        nextPrizeAmount = giveaway.freedSlots[0].amount;
        nextTierLabel = giveaway.freedSlots[0].tierLabel;
      } else {
        const nextRank = giveaway.nextRank || giveaway.slotsClaimed + 1;
        const matchedTier = giveaway.tiers.find(
          (t) => nextRank >= t.startRank && nextRank <= t.endRank
        );
        if (matchedTier) {
          nextPrizeAmount = matchedTier.amount;
          nextTierLabel = matchedTier.label;
        }
      }
    }

    return res.json({
      giveaway: {
        id: giveaway._id,
        slug: giveaway.slug,
        title: giveaway.title,
        description: giveaway.description,
        coverImageUrl: giveaway.coverImageUrl,
        currency: giveaway.currency,
        chain: (() => {
          const resolvedChain = giveaway.chain || (giveaway.currency === 'USDT' ? 'TRC20' : null);
          if (giveaway.currency === 'USDT') {
            console.log(`[getPublicGiveaway] Giveaway ${giveaway._id} (${giveaway.slug}) USDT chain from DB: "${giveaway.chain}" → resolved: "${resolvedChain}"`);
          }
          return resolvedChain;
        })(),
        payoutMode: giveaway.payoutMode || 'fixed',
        tiers: giveaway.payoutMode === 'tiered' ? giveaway.tiers || [] : [],
        amountPerRecipient: giveaway.amountPerRecipient,
        nextPrizeAmount,
        nextTierLabel,
        totalSlots: giveaway.totalSlots,
        slotsClaimed: giveaway.slotsClaimed,
        slotsRemaining: Math.max(0, giveaway.totalSlots - giveaway.slotsClaimed),
        status: giveaway.status,
        startsAt: giveaway.startsAt || null,
        isScheduled,
        serverTime: now.toISOString(),
        isFullyClaimed,
        isCancelled: giveaway.status === 'cancelled',
        isExpired: giveaway.status === 'expired',
        expiresAt: giveaway.expiresAt,
        settings: giveaway.settings,
        hostName,
        seo: {
          title: `${giveaway.title} | Sprinkl`,
          description: `Claim your share of ${giveaway.currency} from ${hostName}`,
          url: `${process.env.DOMAIN || 'https://sprinkl.biz'}/g/${giveaway.slug}`,
        },
      },
    });
  } catch (err) {
    next(err);
  }
};

export const getBanks = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const banks = await flutterwaveService.getBankList();
    return res.json({ banks });
  } catch (err) {
    next(err);
  }
};

export const resolveBank = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { accountNumber, bankCode } = req.body;
    if (!accountNumber || !bankCode) {
      return res.status(400).json({ error: 'Account number and bank code are required' });
    }

    const resolved = await flutterwaveService.resolveAccount(accountNumber, bankCode);
    return res.json({ resolved });
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }
};

async function parseAndValidateDestination(
  giveaway: IGiveaway,
  data: z.infer<typeof claimSchema>
): Promise<{ normalizedDestination: string; destinationObj: any; error?: string }> {
  if (giveaway.currency === 'NGN') {
    if (!data.accountNumber || !data.bankCode) {
      return {
        normalizedDestination: '',
        destinationObj: {},
        error: 'Bank account number and bank choice are required for NGN claims',
      };
    }
    if (data.accountNumber.length !== 10) {
      return {
        normalizedDestination: '',
        destinationObj: {},
        error: 'Nigerian bank account numbers must be 10 digits',
      };
    }

    const normalizedDestination = `${data.bankCode}:${data.accountNumber.trim()}`;
    return {
      normalizedDestination,
      destinationObj: {
        bankCode: data.bankCode.trim(),
        bankName: data.bankName || '',
        accountNumber: data.accountNumber.trim(),
        resolvedAccountName: data.resolvedAccountName || data.claimantName,
        normalized: normalizedDestination,
      },
    };
  }

  if (giveaway.currency === 'AIRTIME') {
    const rawPhone = (data.phoneNumber || data.claimantPhone || '').trim().replace(/[^0-9+]/g, '');
    let cleanPhone = rawPhone;
    if (cleanPhone.startsWith('+234')) {
      cleanPhone = '0' + cleanPhone.slice(4);
    } else if (cleanPhone.startsWith('234') && cleanPhone.length === 13) {
      cleanPhone = '0' + cleanPhone.slice(3);
    }

    if (!/^0[789][01]\d{8}$/.test(cleanPhone)) {
      return {
        normalizedDestination: '',
        destinationObj: {},
        error: 'Please enter a valid 11-digit Nigerian phone number (e.g. 08012345678)',
      };
    }

    const detected = detectCarrier(cleanPhone);
    const chosenNetwork = (data.network?.toUpperCase() || detected || 'MTN') as
      | 'MTN'
      | 'AIRTEL'
      | 'GLO'
      | '9MOBILE';

    const normalizedDestination = `AIRTIME:${cleanPhone}`;
    return {
      normalizedDestination,
      destinationObj: {
        phoneNumber: cleanPhone,
        network: chosenNetwork,
        normalized: normalizedDestination,
      },
    };
  }

  // USDT
  const chain = (giveaway.chain as 'TRC20' | 'BEP20') || 'TRC20';
  if (!data.walletAddress) {
    return {
      normalizedDestination: '',
      destinationObj: {},
      error: 'USDT wallet address is required',
    };
  }

  if (!cryptoService.validateAddress(data.walletAddress, chain)) {
    return {
      normalizedDestination: '',
      destinationObj: {},
      error: `This giveaway pays out on ${chain}. The provided address is not a valid ${chain} USDT address. ${
        chain === 'BEP20'
          ? 'Address must be a valid 42-character Binance Smart Chain (BEP-20) address starting with "0x".'
          : 'Address must be a valid 34-character TRON (TRC-20) address starting with "T".'
      }`,
    };
  }

  const isContract = await cryptoService.isContractAddress(data.walletAddress, chain);
  if (isContract) {
    console.warn(
      `[claimController] Notice: Address ${data.walletAddress} (${chain}) is a smart contract / exchange proxy address.`
    );
  }

  const normalizedDestination = cryptoService.normalizeAddress(data.walletAddress, chain);
  return {
    normalizedDestination,
    destinationObj: {
      chain,
      walletAddress: data.walletAddress.trim(),
      normalized: normalizedDestination,
    },
  };
}

function resolveTierForRank(giveaway: IGiveaway, rank: number): { amount: number; tierLabel?: string } {
  if (giveaway.payoutMode === 'tiered' && giveaway.tiers && giveaway.tiers.length > 0) {
    const matched = giveaway.tiers.find((t) => rank >= t.startRank && rank <= t.endRank);
    if (matched) {
      return { amount: matched.amount, tierLabel: matched.label };
    }
  }
  return { amount: giveaway.amountPerRecipient };
}

export const submitClaim = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = claimSchema.parse(req.body);
    const slug = req.params.slug;

    const giveaway = await Giveaway.findOne({ slug, status: 'active' });
    if (!giveaway) {
      return res.status(404).json({ error: 'Active giveaway not found' });
    }

    // Enforce Giveaway Scheduling lock
    if (giveaway.startsAt && new Date(giveaway.startsAt) > new Date()) {
      return res.status(403).json({
        error: 'This giveaway has not started yet. Check back when the countdown ends!',
        code: 'GIVEAWAY_NOT_STARTED',
        startsAt: giveaway.startsAt,
      });
    }

    if (giveaway.expiresAt && new Date() > new Date(giveaway.expiresAt)) {
      giveaway.status = 'expired';
      await giveaway.save();
      return res.status(400).json({ error: 'This giveaway has expired.' });
    }

    if (giveaway.slotsClaimed >= giveaway.totalSlots) {
      return res.status(400).json({
        error: 'All slots for this giveaway have been claimed!',
        code: 'SLOTS_FULL',
      });
    }

    const { normalizedDestination, destinationObj, error: destError } =
      await parseAndValidateDestination(giveaway, data);
    if (destError) {
      return res.status(400).json({ error: destError });
    }

    // 1. Check duplicate claim by destination (bank account, phone number, or wallet address)
    const existingClaimByDest = await Claim.findOne({
      giveaway: giveaway._id,
      'destination.normalized': normalizedDestination,
      status: { $in: ['pending', 'processing', 'paid'] },
    });
    if (existingClaimByDest) {
      return res.status(409).json({
        error:
          'You have already claimed this giveaway! Each bank account, phone number, or wallet address can only claim once.',
      });
    }

    // 2. Check duplicate claim by device fingerprint (enforce 1 claim per physical device/browser)
    if (data.deviceFingerprint) {
      const existingClaimByDevice = await Claim.findOne({
        giveaway: giveaway._id,
        'meta.deviceFingerprint': data.deviceFingerprint,
        status: { $in: ['pending', 'processing', 'paid'] },
      });
      if (existingClaimByDevice) {
        return res.status(409).json({
          error:
            'You have already claimed this giveaway on this device! Each participant is limited to one claim per drop.',
        });
      }
    }

    // 3. Network abuse & bot-drain protection (allow multiple legitimate claims per public IP for Wi-Fi, offices, and mobile CGNAT)
    const clientIp = getClientIp(req);
    const isLocalOrPrivate = isLocalOrPrivateIp(clientIp);

    if (clientIp && !isLocalOrPrivate) {
      // Allow up to 30 claims from the same public IP on a single giveaway to accommodate shared networks
      // (mobile CGNAT, campus/office Wi-Fi), while 1-claim-per-deviceFingerprint & destination still apply.
      const MAX_CLAIMS_PER_IP = 30;
      const claimsFromSameIp = await Claim.countDocuments({
        giveaway: giveaway._id,
        'meta.ipAddress': clientIp,
        status: { $in: ['pending', 'processing', 'paid'] },
      });
      if (claimsFromSameIp >= MAX_CLAIMS_PER_IP) {
        return res.status(429).json({
          error:
            'Network claim limit reached for this giveaway. Please try again using your cellular mobile data.',
        });
      }
    }

    if (giveaway.settings?.restrictFirstTimeClaimantsOnly) {
      const previousClaim = await Claim.findOne({
        'destination.normalized': normalizedDestination,
        status: { $in: ['paid', 'processing', 'pending'] },
      });
      if (previousClaim) {
        return res.status(400).json({
          error:
            'This host restricted claims to first-time platform users only. Your account/wallet has claimed before.',
        });
      }
    }

    // Atomic slot allocation (supports both fixed and tiered giveaways with freedSlot recovery)
    let assignedRank = 1;
    let assignedAmount = giveaway.amountPerRecipient;
    let assignedTierLabel: string | undefined = undefined;
    let allocatedFromFreedSlot = false;
    let newSlotsClaimed = 0;

    if (giveaway.payoutMode === 'tiered') {
      // First attempt to claim a previously freed slot (from an earlier failed transfer)
      const prevWithFreed = await Giveaway.findOneAndUpdate(
        {
          _id: giveaway._id,
          status: 'active',
          'freedSlots.0': { $exists: true },
          slotsClaimed: { $lt: giveaway.totalSlots },
        },
        {
          $pop: { freedSlots: -1 },
          $inc: { slotsClaimed: 1 },
        },
        { new: false }
      );

      if (prevWithFreed && prevWithFreed.freedSlots && prevWithFreed.freedSlots.length > 0) {
        const freed = prevWithFreed.freedSlots[0];
        assignedRank = freed.rank;
        assignedAmount = freed.amount;
        assignedTierLabel = freed.tierLabel;
        allocatedFromFreedSlot = true;
        newSlotsClaimed = prevWithFreed.slotsClaimed + 1;
      } else {
        // Allocate the next sequential rank
        const prevDoc = await Giveaway.findOneAndUpdate(
          {
            _id: giveaway._id,
            status: 'active',
            slotsClaimed: { $lt: giveaway.totalSlots },
            nextRank: { $lte: giveaway.totalSlots },
          },
          { $inc: { slotsClaimed: 1, nextRank: 1 } },
          { new: false }
        );

        if (!prevDoc) {
          return res.status(400).json({
            error: 'Sorry! The last slot was just taken by another claimant.',
            code: 'SLOTS_FULL',
          });
        }

        assignedRank = prevDoc.nextRank || prevDoc.slotsClaimed + 1;
        const resolved = resolveTierForRank(giveaway, assignedRank);
        assignedAmount = resolved.amount;
        assignedTierLabel = resolved.tierLabel;
        newSlotsClaimed = prevDoc.slotsClaimed + 1;
      }
    } else {
      const updatedGiveaway = await Giveaway.findOneAndUpdate(
        { _id: giveaway._id, status: 'active', slotsClaimed: { $lt: giveaway.totalSlots } },
        { $inc: { slotsClaimed: 1 } },
        { new: true }
      );

      if (!updatedGiveaway) {
        return res.status(400).json({
          error: 'Sorry! The last slot was just taken by another claimant.',
          code: 'SLOTS_FULL',
        });
      }

      assignedRank = updatedGiveaway.slotsClaimed;
      assignedAmount = giveaway.amountPerRecipient;
      newSlotsClaimed = updatedGiveaway.slotsClaimed;
    }

    if (newSlotsClaimed >= giveaway.totalSlots) {
      await Giveaway.findByIdAndUpdate(giveaway._id, { status: 'completed' });
    }

    const idempotencyKey = `CLAIM_${giveaway._id}_${normalizedDestination}_${Date.now()}`;

    let claim;
    try {
      claim = new Claim({
        giveaway: giveaway._id,
        claimantName:
          data.claimantName ||
          data.resolvedAccountName ||
          (giveaway.currency === 'AIRTIME'
            ? `${destinationObj.network || 'VTU'} (${destinationObj.phoneNumber})`
            : data.walletAddress
            ? `${data.chain || 'USDT'} Claimant`
            : 'Sprinkl Claimant'),
        claimantContact: {
          email: data.claimantEmail || '',
          phone: data.claimantPhone || '',
        },
        currency: giveaway.currency,
        destination: destinationObj,
        amount: assignedAmount,
        slotRank: assignedRank,
        tierLabel: assignedTierLabel,
        status: 'pending',
        idempotencyKey,
        meta: {
          ipAddress: clientIp || req.ip || '',
          userAgent: req.get('user-agent'),
          deviceFingerprint: data.deviceFingerprint || '',
          captchaVerified: true,
        },
      });

      await claim.save();
    } catch (dbErr: any) {
      // Roll back the slot allocation cleanly
      if (giveaway.payoutMode === 'tiered') {
        if (allocatedFromFreedSlot) {
          await Giveaway.findByIdAndUpdate(giveaway._id, {
            $inc: { slotsClaimed: -1 },
            $push: {
              freedSlots: { rank: assignedRank, amount: assignedAmount, tierLabel: assignedTierLabel },
            },
            $set: { status: 'active' },
          });
        } else {
          await Giveaway.findByIdAndUpdate(giveaway._id, {
            $inc: { slotsClaimed: -1 },
            $push: {
              freedSlots: { rank: assignedRank, amount: assignedAmount, tierLabel: assignedTierLabel },
            },
            $set: { status: 'active' },
          });
        }
      } else {
        await Giveaway.findByIdAndUpdate(giveaway._id, {
          $inc: { slotsClaimed: -1 },
          $set: { status: 'active' },
        });
      }

      if (dbErr.code === 11000) {
        return res.status(409).json({
          error:
            'You have already claimed this giveaway! Each bank account, wallet address, or IP address can only claim once.',
        });
      }
      throw dbErr;
    }

    await PayoutWorker.enqueuePayout(claim._id.toString());

    return res.status(201).json({
      message: 'Claim submitted successfully! Payout processing initiated.',
      claim: {
        id: claim._id,
        status: claim.status,
        amount: claim.amount,
        currency: claim.currency,
        slotRank: claim.slotRank,
        tierLabel: claim.tierLabel,
        claimantName: claim.claimantName,
        idempotencyKey: claim.idempotencyKey,
        successMessage: giveaway.settings?.successMessage || 'Thank you for participating!',
      },
    });
  } catch (err: any) {
    if (err.name === 'ZodError') {
      return res.status(400).json({ error: err.errors[0].message });
    }
    next(err);
  }
};

export const joinWaitlist = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = claimSchema.parse(req.body);
    const slug = req.params.slug;

    const giveaway = await Giveaway.findOne({ slug });
    if (!giveaway) {
      return res.status(404).json({ error: 'Giveaway not found' });
    }

    if (giveaway.status === 'cancelled' || giveaway.status === 'expired') {
      return res.status(400).json({ error: 'This giveaway is no longer accepting entries.' });
    }

    if (giveaway.expiresAt && new Date() > new Date(giveaway.expiresAt)) {
      return res.status(400).json({ error: 'This giveaway has expired.' });
    }

    if (giveaway.startsAt && new Date(giveaway.startsAt) > new Date()) {
      return res.status(403).json({
        error: 'This giveaway has not started yet. Check back when the countdown ends!',
      });
    }

    // Only allow joining waitlist when slots are full
    if (giveaway.status !== 'completed' && giveaway.slotsClaimed < giveaway.totalSlots) {
      return res.status(400).json({
        error: 'Slots are still open! You can claim directly right now.',
        code: 'SLOTS_AVAILABLE',
      });
    }

    const { normalizedDestination, destinationObj, error: destError } =
      await parseAndValidateDestination(giveaway, data);
    if (destError) {
      return res.status(400).json({ error: destError });
    }

    // Prevent joining waitlist if already claimed
    const existingClaim = await Claim.findOne({
      giveaway: giveaway._id,
      'destination.normalized': normalizedDestination,
      status: { $in: ['pending', 'processing', 'paid'] },
    });
    if (existingClaim) {
      return res.status(409).json({
        error: 'You have already claimed this giveaway!',
      });
    }

    // Prevent duplicate waitlist entry by destination
    const existingWaitlist = await WaitlistEntry.findOne({
      giveaway: giveaway._id,
      'destination.normalized': normalizedDestination,
    });
    if (existingWaitlist) {
      return res.status(409).json({
        error: 'Your details are already on standby for this giveaway.',
      });
    }

    // Prevent duplicate waitlist entry by device fingerprint
    if (data.deviceFingerprint) {
      const existingByDevice = await WaitlistEntry.findOne({
        giveaway: giveaway._id,
        'meta.deviceFingerprint': data.deviceFingerprint,
      });
      if (existingByDevice) {
        return res.status(409).json({
          error: 'This device is already registered on standby for this giveaway.',
        });
      }
    }

    if (giveaway.settings?.restrictFirstTimeClaimantsOnly) {
      const previousClaim = await Claim.findOne({
        'destination.normalized': normalizedDestination,
        status: { $in: ['paid', 'processing', 'pending'] },
      });
      if (previousClaim) {
        return res.status(400).json({
          error:
            'This host restricted claims to first-time platform users only. Your account/wallet has claimed before.',
        });
      }
    }

    const clientIp = getClientIp(req);

    await WaitlistEntry.create({
      giveaway: giveaway._id,
      claimantName:
        data.claimantName ||
        data.resolvedAccountName ||
        (giveaway.currency === 'AIRTIME'
          ? `${destinationObj.network || 'VTU'} (${destinationObj.phoneNumber})`
          : data.walletAddress
          ? `${data.chain || 'USDT'} Claimant`
          : 'Sprinkl Claimant'),
      claimantContact: {
        email: data.claimantEmail || '',
        phone: data.claimantPhone || '',
      },
      currency: giveaway.currency,
      destination: destinationObj,
      status: 'waiting',
      meta: {
        ipAddress: clientIp || req.ip || '',
        userAgent: req.get('user-agent'),
        deviceFingerprint: data.deviceFingerprint || '',
        captchaVerified: true,
      },
    });

    // Note: Intentionally do NOT expose queue position or waitlist count to users
    return res.status(201).json({
      message:
        'Standby registered! If a payout slot opens up, your reward will be processed automatically.',
      waitlisted: true,
    });
  } catch (err: any) {
    if (err.name === 'ZodError') {
      return res.status(400).json({ error: err.errors[0].message });
    }
    if (err.code === 11000) {
      return res.status(409).json({
        error: 'Your details are already on standby for this giveaway.',
      });
    }
    next(err);
  }
};

export const getClaimStatus = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const claim = await Claim.findById(req.params.claimId);
    if (!claim) {
      return res.status(404).json({ error: 'Claim record not found' });
    }

    return res.json({
      claim: {
        id: claim._id,
        status: claim.status,
        amount: claim.amount,
        currency: claim.currency,
        slotRank: claim.slotRank,
        tierLabel: claim.tierLabel,
        claimantName: claim.claimantName,
        destination:
          claim.currency === 'AIRTIME'
            ? { phoneNumber: claim.destination?.phoneNumber, network: claim.destination?.network }
            : undefined,
        payoutReference: claim.payoutReference,
        failureReason: claim.failureReason,
        createdAt: claim.createdAt,
      },
    });
  } catch (err) {
    next(err);
  }
};
