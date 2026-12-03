import Claim from '../models/Claim';
import Giveaway from '../models/Giveaway';
import Transaction from '../models/Transaction';
import LedgerEntry from '../models/LedgerEntry';
import LedgerService from '../services/ledgerService';
import flutterwaveService from '../services/flutterwaveService';
import cryptoService from '../services/cryptoService';
import WaitlistService from '../services/waitlistService';
import PushService from '../services/pushService';

export class PayoutWorker {
  static async processPayout(claimId: string) {
    const claim = await Claim.findById(claimId).populate('giveaway');
    if (!claim) {
      console.error(`[PayoutWorker] Claim not found: ${claimId}`);
      return;
    }

    if (claim.status === 'paid') {
      console.log(`[PayoutWorker] Claim ${claimId} already paid, skipping.`);
      return claim;
    }

    claim.status = 'processing';
    await claim.save();

    const giveaway: any = claim.giveaway;
    const hostId = giveaway.host;

    try {
      let payoutRef: string | undefined = undefined;
      let rawResponse: any = null;
      let providerName: 'flutterwave' | 'nowpayments' | 'tron' | 'bsc' = 'flutterwave';

      if (claim.currency === 'NGN') {
        providerName = 'flutterwave';
        const res = await flutterwaveService.initiateTransfer({
          amountKobo: claim.amount,
          bankCode: claim.destination.bankCode || '',
          accountNumber: claim.destination.accountNumber || '',
          accountName: claim.destination.resolvedAccountName || claim.claimantName,
          reason: `Sprinkl: ${giveaway.title}`,
          reference: claim.idempotencyKey,
        });

        payoutRef = res.transferCode || res.reference;
        rawResponse = res;
      } else if (claim.currency === 'AIRTIME') {
        providerName = 'flutterwave';
        const amountNaira = Math.round(claim.amount / 100);
        const res = await flutterwaveService.sendAirtimePayout({
          phoneNumber: claim.destination.phoneNumber || '',
          amountNaira,
          network: claim.destination.network || 'VTU',
          reference: claim.idempotencyKey,
        });

        payoutRef = res.reference;
        rawResponse = res;
      } else if (claim.currency === 'USDT') {
        const chain = (claim.destination?.chain || giveaway.chain || 'TRC20') as 'TRC20' | 'BEP20';
        const res = await cryptoService.sendUsdtPayout({
          destinationAddress: claim.destination?.walletAddress || '',
          amountUsdtInteger: claim.amount,
          chain,
          reference: claim.idempotencyKey,
        });

        providerName = (res.provider as any) || (chain === 'BEP20' ? 'bsc' : 'tron');
        payoutRef = res.txHash;
        rawResponse = res;
      }

      const requiresEmailConfirm = Boolean(rawResponse?.requiresEmailVerification);

      if (requiresEmailConfirm) {
        // Payout submitted to NOWPayments but held waiting for email verification
        claim.status = 'processing';
        claim.payoutReference = payoutRef;
        claim.failureReason =
          'NOWPayments withdrawal confirmation sent to email. Click the confirmation link in your NOWPayments email (or set NOWPAYMENTS_2FA_SECRET in .env for instant automated payouts).';
        await claim.save();

        await Transaction.create({
          user: hostId,
          relatedClaim: claim._id,
          provider: providerName,
          providerReference: payoutRef || claim.idempotencyKey,
          direction: 'outbound',
          currency: claim.currency,
          amount: claim.amount,
          status: 'pending',
          rawPayload: rawResponse,
        });

        console.log(
          `[PayoutWorker] Claim ${claim._id} marked as 'processing' (awaiting NOWPayments email/2FA confirmation).`
        );
        return;
      }

      claim.status = 'paid';
      claim.payoutReference = payoutRef;
      claim.failureReason = undefined;
      await claim.save();

      const beneficiaryName =
        claim.destination?.resolvedAccountName ||
        claim.claimantName ||
        (claim.currency === 'AIRTIME'
          ? `${claim.destination?.network || 'VTU'} (${claim.destination?.phoneNumber})`
          : claim.currency === 'USDT'
          ? 'Crypto Claimant'
          : 'Bank Claimant');
      const beneficiaryAccount =
        claim.currency === 'AIRTIME'
          ? claim.destination?.phoneNumber || 'N/A'
          : claim.destination?.accountNumber || claim.destination?.walletAddress || 'N/A';
      const beneficiaryBank =
        claim.currency === 'AIRTIME'
          ? claim.destination?.network || 'VTU Airtime'
          : claim.destination?.bankName || claim.destination?.chain || 'N/A';

      const ledgerCurrency = claim.currency === 'AIRTIME' ? 'NGN' : claim.currency;
      await LedgerService.debitPayout({
        userId: hostId,
        currency: ledgerCurrency,
        amount: claim.amount,
        claimId: claim._id,
        beneficiaryName,
        beneficiaryAccount,
        beneficiaryBank,
        status: 'paid',
        note: `Payout for "${giveaway.title}"`,
      });

      await Transaction.create({
        user: hostId,
        relatedClaim: claim._id,
        provider: providerName,
        providerReference: payoutRef || claim.idempotencyKey,
        direction: 'outbound',
        currency: claim.currency,
        amount: claim.amount,
        status: 'success',
        rawPayload: rawResponse,
      });

      await Giveaway.findByIdAndUpdate(giveaway._id, {
        $inc: { 'stats.totalDistributed': claim.amount },
      });

      if (giveaway.slotsClaimed >= giveaway.totalSlots) {
        await Giveaway.findByIdAndUpdate(giveaway._id, { status: 'completed' });
        PushService.sendToUser(hostId, {
          title: 'Giveaway 100% Claimed!',
          body: `All ${giveaway.totalSlots} slots for "${giveaway.title}" have been claimed and paid.`,
          url: `/dashboard/giveaway/${giveaway._id}`,
          tag: `giveaway-completed-${giveaway._id}`,
        }).catch(() => {});
      }

      console.log(`[PayoutWorker] Claim ${claimId} successfully paid to ${beneficiaryName}! Ref: ${payoutRef}`);
      return claim;
    } catch (err: any) {
      console.error(`[PayoutWorker] Payout failed for Claim ${claimId}:`, err.message);

      let cleanFailureReason = err.message || 'Disbursement failed';
      const lowerErr = cleanFailureReason.toLowerCase();
      if (
        lowerErr.includes('invalid_address') ||
        lowerErr.includes('invalid address')
      ) {
        cleanFailureReason =
          'Invalid wallet address. Please check your address format and ensure it matches the required USDT chain.';
      }

      claim.status = 'failed';
      claim.failureReason = cleanFailureReason;
      // Free the destination uniqueness lock so claimant can retry
      if (claim.destination && claim.destination.normalized) {
        claim.destination.normalized = `FAILED_${Date.now()}_${claim.destination.normalized}`;
      }
      await claim.save();

      // Silently auto-promote next waitlisted claimant if one is waiting; otherwise return the slot
      const promotedFromWaitlist = await WaitlistService.promoteNextForFailedSlot(
        giveaway._id,
        claim
      );

      if (promotedFromWaitlist) {
        await Giveaway.findByIdAndUpdate(giveaway._id, {
          $inc: { 'stats.failedClaimAttempts': 1 },
        });
      } else {
        const restoreUpdate: any = {
          $inc: { slotsClaimed: -1, 'stats.failedClaimAttempts': 1 },
          $set: { status: 'active' },
        };
        if (giveaway.payoutMode === 'tiered' && claim.slotRank) {
          restoreUpdate.$push = {
            freedSlots: {
              rank: claim.slotRank,
              amount: claim.amount,
              tierLabel: claim.tierLabel,
            },
          };
        }
        await Giveaway.findByIdAndUpdate(giveaway._id, restoreUpdate);
      }

      // Record a failed ledger entry for transparency in host ledger history
      try {
        const beneficiaryName =
          claim.destination?.resolvedAccountName ||
          claim.claimantName ||
          (claim.currency === 'AIRTIME'
            ? `${claim.destination?.network || 'VTU'} (${claim.destination?.phoneNumber})`
            : claim.currency === 'USDT'
            ? 'Crypto Claimant'
            : 'Bank Claimant');
        const beneficiaryAccount =
          claim.currency === 'AIRTIME'
            ? claim.destination?.phoneNumber || 'N/A'
            : claim.destination?.accountNumber || claim.destination?.walletAddress || 'N/A';
        const beneficiaryBank =
          claim.currency === 'AIRTIME'
            ? claim.destination?.network || 'VTU Airtime'
            : claim.destination?.bankName || claim.destination?.chain || 'N/A';

        const ledgerCurrency = claim.currency === 'AIRTIME' ? 'NGN' : claim.currency;
        const wallet = await LedgerService.getOrCreateWallet(hostId, ledgerCurrency);

        await LedgerEntry.create({
          user: hostId,
          currency: ledgerCurrency,
          type: 'payout',
          status: 'failed',
          amount: claim.amount,
          direction: 'debit',
          referenceType: 'Claim',
          referenceId: claim._id,
          balanceAfter: wallet.available + wallet.reserved,
          beneficiaryName,
          beneficiaryAccount,
          beneficiaryBank,
          note: `Failed Payout: ${err.message || 'Disbursement failed'}`,
        });
      } catch (ledgerErr) {
        console.error('[PayoutWorker] Failed to write failed ledger record:', ledgerErr);
      }

      throw err;
    }
  }

  static async enqueuePayout(claimId: string) {
    setImmediate(async () => {
      try {
        await PayoutWorker.processPayout(claimId);
      } catch (e: any) {
        console.error(`[PayoutWorker Background Queue Error]`, e.message);
      }
    });
  }
}

export default PayoutWorker;
