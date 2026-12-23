import { Response, NextFunction } from 'express';
import { z } from 'zod';
import { nanoid } from 'nanoid';
import { AuthRequest } from '../middleware/auth';
import flutterwaveService from '../services/flutterwaveService';
import Transaction from '../models/Transaction';
import LedgerService from '../services/ledgerService';
import { getClientIp } from '../utils/ipHelper';

const cardChargeSchema = z.object({
  amount: z.number().positive().min(1, 'Minimum USD card payment is $1.00').max(50000, 'Maximum single charge is $50,000'),
  currency: z.literal('USD').optional().default('USD'),
  card_number: z.string().transform((v) => v.replace(/\s+/g, '')).refine((v) => /^\d{13,19}$/.test(v), 'Enter a valid 13–19 digit card number'),
  cvv: z.string().trim().refine((v) => /^\d{3,4}$/.test(v), 'CVV must be 3 or 4 digits'),
  expiry_month: z.string().trim().refine((v) => /^(0?[1-9]|1[0-2])$/.test(v), 'Expiry month must be 01–12'),
  expiry_year: z.string().trim().refine((v) => /^\d{2,4}$/.test(v), 'Expiry year must be 2 or 4 digits'),
  email: z.string().trim().email('Valid email address is required'),
  fullname: z.string().trim().min(2, 'Cardholder full name is required').max(120),
  phone_number: z.string().trim().max(30).optional().or(z.literal('')),
  note: z.string().trim().max(240).optional().or(z.literal('')),
  creditUsdtWallet: z.boolean().optional().default(true),
  tx_ref: z.string().trim().optional(),
  device_fingerprint: z.string().trim().optional(),
  authorization: z
    .object({
      mode: z.enum(['pin', 'avs_noauth']),
      pin: z.string().trim().optional(),
      city: z.string().trim().optional(),
      address: z.string().trim().optional(),
      state: z.string().trim().optional(),
      country: z.string().trim().optional(),
      zipcode: z.string().trim().optional(),
    })
    .optional(),
});

const validateOtpSchema = z.object({
  flw_ref: z.string().trim().min(3),
  otp: z.string().trim().min(3).max(12),
  tx_ref: z.string().trim().optional(),
});

const verifySchema = z.object({
  transactionId: z.union([z.string(), z.number()]).optional(),
  txRef: z.string().trim().optional(),
});

function sanitizeFlwDataForStorage(flwData: any, extraMeta: Record<string, any> = {}) {
  const card = flwData?.card
    ? {
        first_6digits: flwData.card.first_6digits,
        last_4digits: flwData.card.last_4digits,
        issuer: flwData.card.issuer,
        country: flwData.card.country,
        type: flwData.card.type,
        expiry: flwData.card.expiry,
      }
    : undefined;

  return {
    flwId: flwData?.id,
    tx_ref: flwData?.tx_ref,
    flw_ref: flwData?.flw_ref,
    status: flwData?.status,
    processor_response: flwData?.processor_response,
    auth_model: flwData?.auth_model,
    charged_amount: flwData?.charged_amount,
    app_fee: flwData?.app_fee,
    currency: flwData?.currency || 'USD',
    card,
    ...extraMeta,
  };
}

/**
 * Helper to finalize & idempotently credit a verified successful USD card charge.
 */
async function finalizeVerifiedUsdCharge(
  adminId: any,
  txRef: string,
  flwData: any,
  creditUsdtWalletDefault = true
) {
  const amountUsd = Number(flwData?.amount || 0);
  const amountCents = Math.round(amountUsd * 100);

  // Atomically mark transaction success (only transitions once!)
  const existingTx = await Transaction.findOne({ provider: 'flutterwave', providerReference: txRef });
  const shouldCreditWallet =
    existingTx?.rawPayload?.creditUsdtWallet !== undefined
      ? Boolean(existingTx.rawPayload.creditUsdtWallet)
      : creditUsdtWalletDefault;

  const alreadyCredited = Boolean(existingTx?.status === 'success' && existingTx?.rawPayload?.walletCredited);

  const txDoc = await Transaction.findOneAndUpdate(
    { provider: 'flutterwave', providerReference: txRef },
    {
      $set: {
        user: adminId,
        direction: 'inbound',
        currency: 'USD',
        amount: amountCents,
        status: 'success',
        rawPayload: sanitizeFlwDataForStorage(flwData, {
          adminDirectCard: true,
          note: existingTx?.rawPayload?.note || '',
          creditUsdtWallet: shouldCreditWallet,
          walletCredited: alreadyCredited || shouldCreditWallet,
          customerEmail: flwData?.customer?.email || existingTx?.rawPayload?.customerEmail,
          customerName: flwData?.customer?.name || existingTx?.rawPayload?.customerName,
        }),
      },
    },
    { upsert: true, new: true }
  );

  // Optional 1:1 USDT wallet credit (1 USD = 1 USDT = 1,000,000 micro-USDT), strictly once!
  let walletCreditedNow = false;
  if (shouldCreditWallet && !alreadyCredited && amountUsd > 0) {
    const microUsdt = Math.round(amountUsd * 1_000_000);
    await LedgerService.creditWallet({
      userId: adminId,
      currency: 'USDT',
      amount: microUsdt,
      referenceType: 'FlutterwaveTransaction',
      referenceId: txDoc._id,
      note: `Admin USD Card Payment ($${amountUsd.toFixed(2)} USD, Ref: ${txRef})`,
    });
    walletCreditedNow = true;
  }

  return { txDoc, walletCreditedNow, amountUsd };
}

/**
 * POST /api/admin/card-payment/charge
 * Initiates (or completes PIN / AVS authorization for) a direct USD card charge.
 * Strictly admin-only. Never logs or stores raw PAN/CVV/PIN.
 */
export const initiateAdminCardCharge = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const data = cardChargeSchema.parse(req.body);
    const adminActor = req.admin || req.user!;
    const txRef = data.tx_ref?.trim() || `ADM_USD_${Date.now()}_${nanoid(6)}`;
    const expiryYear2 = data.expiry_year.length === 4 ? data.expiry_year.slice(-2) : data.expiry_year;
    const expiryMonth2 = data.expiry_month.padStart(2, '0');
    const domain = process.env.DOMAIN || 'https://www.sprinkl.biz';
    const clientIp = getClientIp(req) || '127.0.0.1';

    const flwPayload: Record<string, any> = {
      card_number: data.card_number,
      cvv: data.cvv,
      expiry_month: expiryMonth2,
      expiry_year: expiryYear2,
      currency: 'USD',
      amount: Number(data.amount.toFixed(2)),
      email: data.email,
      fullname: data.fullname,
      card_holder_name: data.fullname,
      tx_ref: txRef,
      redirect_url: `${domain}/admin?tab=card-payment&tx_ref=${encodeURIComponent(txRef)}`,
      client_ip: clientIp,
      meta: {
        sideNote: data.note || 'Admin USD Direct Card Payment',
      },
    };

    if (data.phone_number) {
      flwPayload.phone_number = data.phone_number;
    }
    if (data.device_fingerprint) {
      flwPayload.device_fingerprint = data.device_fingerprint;
    }
    if (data.authorization) {
      flwPayload.authorization = { ...data.authorization };
    }

    // Record/update pending transaction with SAFE metadata only (never PAN/CVV/PIN!)
    const amountCents = Math.round(data.amount * 100);
    await Transaction.findOneAndUpdate(
      { provider: 'flutterwave', providerReference: txRef },
      {
        $set: {
          user: adminActor._id,
          provider: 'flutterwave',
          providerReference: txRef,
          direction: 'inbound',
          currency: 'USD',
          amount: amountCents,
          status: 'pending',
          rawPayload: {
            adminDirectCard: true,
            note: data.note || '',
            creditUsdtWallet: data.creditUsdtWallet,
            customerEmail: data.email,
            customerName: data.fullname,
            card: {
              last_4digits: data.card_number.slice(-4),
            },
          },
        },
      },
      { upsert: true, new: true }
    );

    const flwRes = await flutterwaveService.chargeCard(flwPayload);
    const flwData = flwRes?.data || {};
    const authMeta = flwRes?.meta?.authorization || {};
    const mode = (authMeta.mode || '').toLowerCase();

    // Update transaction metadata with Flutterwave response (still strictly sanitized)
    await Transaction.findOneAndUpdate(
      { provider: 'flutterwave', providerReference: txRef },
      {
        $set: {
          rawPayload: sanitizeFlwDataForStorage(flwData, {
            adminDirectCard: true,
            note: data.note || '',
            creditUsdtWallet: data.creditUsdtWallet,
            customerEmail: data.email,
            customerName: data.fullname,
          }),
        },
      }
    );

    // Case 1: Instant success without extra authorization
    if (flwData.status === 'successful' && flwData.id) {
      const verified = await flutterwaveService.verifyTransaction({ transactionId: flwData.id });
      if (verified?.data?.status === 'successful') {
        const finalized = await finalizeVerifiedUsdCharge(
          adminActor._id,
          txRef,
          verified.data,
          data.creditUsdtWallet
        );
        return res.json({
          status: 'completed',
          nextAction: 'completed',
          message: finalized.walletCreditedNow
            ? `$${finalized.amountUsd.toFixed(2)} USD charged successfully and credited to your USDT wallet!`
            : `$${finalized.amountUsd.toFixed(2)} USD card payment completed successfully!`,
          txRef,
          flwRef: flwData.flw_ref,
          transactionId: flwData.id,
          amountUsd: finalized.amountUsd,
          card: verified.data.card,
        });
      }
    }

    // Case 2: Requires PIN
    if (mode === 'pin') {
      return res.json({
        status: 'authorization_required',
        nextAction: 'pin',
        txRef,
        message: flwData.processor_response || 'Please enter your 4-digit card PIN to authorize this payment.',
      });
    }

    // Case 3: Requires AVS Billing Address (common for USD / International cards)
    if (mode === 'avs_noauth') {
      return res.json({
        status: 'authorization_required',
        nextAction: 'avs_noauth',
        txRef,
        fields: authMeta.fields || ['city', 'address', 'state', 'country', 'zipcode'],
        message:
          flwData.processor_response ||
          'Please enter the card billing address (AVS) to complete this USD charge.',
      });
    }

    // Case 4: Requires OTP validation
    if (mode === 'otp' || flwData.status === 'pending') {
      if (mode === 'redirect' && authMeta.redirect) {
        return res.json({
          status: 'authorization_required',
          nextAction: 'redirect',
          txRef,
          flwRef: flwData.flw_ref,
          transactionId: flwData.id,
          redirectUrl: authMeta.redirect,
          message: 'Complete 3D Secure verification with your card issuer to finish payment.',
        });
      }

      if (flwData.flw_ref) {
        return res.json({
          status: 'authorization_required',
          nextAction: 'otp',
          txRef,
          flwRef: flwData.flw_ref,
          transactionId: flwData.id,
          message:
            flwData.processor_response ||
            'Enter the OTP sent by your bank to complete this USD card payment.',
        });
      }
    }

    // Case 5: 3DS Redirect URL returned directly
    if (mode === 'redirect' && (authMeta.redirect || flwData.auth_url)) {
      return res.json({
        status: 'authorization_required',
        nextAction: 'redirect',
        txRef,
        flwRef: flwData.flw_ref,
        transactionId: flwData.id,
        redirectUrl: authMeta.redirect || flwData.auth_url,
        message: 'Complete 3D Secure verification with your card issuer to finish payment.',
      });
    }

    // Otherwise failed / declined
    await Transaction.findOneAndUpdate(
      { provider: 'flutterwave', providerReference: txRef },
      { $set: { status: 'failed' } }
    );
    return res.status(400).json({
      error: flwData.processor_response || flwRes?.message || 'Card charge was declined.',
      txRef,
    });
  } catch (err: any) {
    if (err.name === 'ZodError') {
      return res.status(400).json({ error: err.errors[0].message });
    }
    return res.status(400).json({ error: err.message || 'Card payment failed.' });
  }
};

/**
 * POST /api/admin/card-payment/validate
 * Submits OTP to Flutterwave /v3/validate-charge and verifies the final payment.
 */
export const validateAdminCardOtp = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const data = validateOtpSchema.parse(req.body);
    const adminActor = req.admin || req.user!;

    const valRes = await flutterwaveService.validateCardCharge(data.flw_ref, data.otp);
    const valData = valRes?.data || {};
    const txRef = data.tx_ref || valData.tx_ref;

    if (valData.id) {
      const verified = await flutterwaveService.verifyTransaction({ transactionId: valData.id });
      const verData = verified?.data || {};

      if (verData.status === 'successful') {
        const finalized = await finalizeVerifiedUsdCharge(adminActor._id, txRef || verData.tx_ref, verData);
        return res.json({
          status: 'completed',
          nextAction: 'completed',
          message: finalized.walletCreditedNow
            ? `$${finalized.amountUsd.toFixed(2)} USD payment confirmed and credited to your USDT wallet!`
            : `$${finalized.amountUsd.toFixed(2)} USD payment confirmed!`,
          txRef: txRef || verData.tx_ref,
          flwRef: verData.flw_ref,
          transactionId: verData.id,
          amountUsd: finalized.amountUsd,
          card: verData.card,
        });
      }

      if (txRef) {
        await Transaction.findOneAndUpdate(
          { provider: 'flutterwave', providerReference: txRef },
          { $set: { status: 'failed' } }
        );
      }

      return res.status(400).json({
        error: verData.processor_response || valData.processor_response || 'Payment could not be verified.',
      });
    }

    return res.status(400).json({
      error: valData.processor_response || valRes?.message || 'OTP validation failed.',
    });
  } catch (err: any) {
    if (err.name === 'ZodError') {
      return res.status(400).json({ error: err.errors[0].message });
    }
    return res.status(400).json({ error: err.message || 'OTP validation failed.' });
  }
};

/**
 * POST /api/admin/card-payment/verify
 * Verifies a 3DS redirect or pending USD card charge by transactionId or txRef.
 */
export const verifyAdminCardPayment = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const data = verifySchema.parse(req.body);
    if (!data.transactionId && !data.txRef) {
      return res.status(400).json({ error: 'transactionId or txRef is required.' });
    }

    const adminActor = req.admin || req.user!;
    const verified = await flutterwaveService.verifyTransaction({
      transactionId: data.transactionId,
      txRef: data.txRef,
    });
    const verData = verified?.data || {};
    const resolvedTxRef = data.txRef || verData.tx_ref;

    if (verData.status === 'successful') {
      const finalized = await finalizeVerifiedUsdCharge(adminActor._id, resolvedTxRef, verData);
      return res.json({
        status: 'completed',
        message: finalized.walletCreditedNow
          ? `$${finalized.amountUsd.toFixed(2)} USD payment verified and credited to your USDT wallet!`
          : `$${finalized.amountUsd.toFixed(2)} USD payment verified!`,
        txRef: resolvedTxRef,
        transactionId: verData.id,
        amountUsd: finalized.amountUsd,
        card: verData.card,
      });
    }

    if (resolvedTxRef && verData.status === 'failed') {
      await Transaction.findOneAndUpdate(
        { provider: 'flutterwave', providerReference: resolvedTxRef },
        { $set: { status: 'failed' } }
      );
    }

    return res.status(400).json({
      error: verData.processor_response || `Transaction status is "${verData.status || 'pending'}".`,
      status: verData.status || 'pending',
    });
  } catch (err: any) {
    return res.status(400).json({ error: err.message || 'Verification failed.' });
  }
};

/**
 * GET /api/admin/card-payment/history
 * Returns recent admin direct USD card transactions.
 */
export const getAdminCardPaymentHistory = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const transactions = await Transaction.find({
      provider: 'flutterwave',
      currency: 'USD',
      'rawPayload.adminDirectCard': true,
    })
      .sort({ createdAt: -1 })
      .limit(25)
      .lean();

    return res.json({ transactions });
  } catch (err) {
    next(err);
  }
};
