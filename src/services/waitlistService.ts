import { Types } from 'mongoose';
import Giveaway from '../models/Giveaway';
import Claim, { IClaim } from '../models/Claim';
import WaitlistEntry from '../models/WaitlistEntry';
import PayoutWorker from '../jobs/payoutWorker';
import { calculateTransferFee } from '../config/fees';

/**
 * Silent Waitlist / Queue Auto-Promotion Service.
 *
 * When a claim payout fails (e.g., invalid bank account or transfer rejection),
 * this service checks if there is a waiting entry in the FIFO waitlist for the
 * giveaway. If found, it atomically promotes the next person in line, assigns
 * them the exact failed slot (rank, tier label, and payout amount), and enqueues
 * their payout automatically — keeping the slot filled without exposing waitlist
 * internals to users.
 */
export class WaitlistService {
  static async promoteNextForFailedSlot(
    giveawayId: Types.ObjectId | string,
    failedClaim: Pick<IClaim, 'amount' | 'currency' | 'slotRank' | 'tierLabel'>
  ): Promise<boolean> {
    try {
      const giveaway = await Giveaway.findById(giveawayId);
      if (!giveaway) return false;

      // Never promote if the host cancelled or the giveaway expired
      if (giveaway.status === 'cancelled' || giveaway.status === 'expired') {
        return false;
      }
      if (giveaway.expiresAt && new Date() > new Date(giveaway.expiresAt)) {
        return false;
      }

      // Loop up to 5 times in case an entry already has an active claim (safety against duplicates)
      for (let attempt = 0; attempt < 5; attempt++) {
        const nextEntry = await WaitlistEntry.findOneAndUpdate(
          { giveaway: giveaway._id, status: 'waiting' },
          { $set: { status: 'promoted', promotedAt: new Date() } },
          { sort: { createdAt: 1 }, new: true }
        );

        if (!nextEntry) {
          return false;
        }

        // Guard: skip if this destination already has a live/paid claim on this giveaway
        const existingClaim = await Claim.findOne({
          giveaway: giveaway._id,
          'destination.normalized': nextEntry.destination.normalized,
          status: { $in: ['pending', 'processing', 'paid'] },
        });
        if (existingClaim) {
          continue;
        }

        const idempotencyKey = `CLAIM_WL_${giveaway._id}_${nextEntry.destination.normalized}_${Date.now()}`;
        const feeBreakdown = calculateTransferFee(
          failedClaim.amount,
          giveaway.currency,
          (giveaway.chain as 'TRC20' | 'BEP20') || (giveaway.currency === 'USDT' ? 'TRC20' : null)
        );

        try {
          const promotedClaim = new Claim({
            giveaway: giveaway._id,
            claimantName: nextEntry.claimantName,
            claimantContact: nextEntry.claimantContact,
            currency: giveaway.currency,
            destination: nextEntry.destination,
            amount: feeBreakdown.grossAmount,
            transferFee: feeBreakdown.transferFee,
            netAmount: feeBreakdown.netAmount,
            slotRank: failedClaim.slotRank,
            tierLabel: failedClaim.tierLabel,
            promotedFromWaitlist: true,
            status: 'pending',
            idempotencyKey,
            meta: nextEntry.meta,
          });

          await promotedClaim.save();

          nextEntry.promotedClaim = promotedClaim._id;
          await nextEntry.save();

          console.log(
            `[WaitlistService] Silently promoted waitlist entry ${nextEntry._id} -> Claim ${promotedClaim._id} (amount: ${failedClaim.amount}, rank: ${failedClaim.slotRank ?? 'N/A'})`
          );

          await PayoutWorker.enqueuePayout(promotedClaim._id.toString());
          return true;
        } catch (saveErr: any) {
          if (saveErr?.code === 11000) {
            // Duplicate destination race — move on to next entry in FIFO queue
            continue;
          }
          console.error('[WaitlistService] Failed to create promoted claim:', saveErr.message);
          return false;
        }
      }

      return false;
    } catch (err: any) {
      console.error('[WaitlistService] promoteNextForFailedSlot error:', err.message);
      return false;
    }
  }
}

export default WaitlistService;
