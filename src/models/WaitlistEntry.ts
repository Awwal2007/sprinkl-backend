import { Schema, model, Document, Types } from 'mongoose';
import { IClaimDestination, IClaimMeta } from './Claim';

export type WaitlistStatus = 'waiting' | 'promoted' | 'expired';

export interface IWaitlistEntry extends Document {
  _id: Types.ObjectId;
  giveaway: Types.ObjectId;
  claimantName: string;
  claimantContact?: {
    email?: string;
    phone?: string;
  };
  currency: 'NGN' | 'USDT' | 'AIRTIME';
  destination: IClaimDestination;
  status: WaitlistStatus;
  promotedClaim?: Types.ObjectId;
  promotedAt?: Date;
  meta: IClaimMeta;
  createdAt: Date;
  updatedAt: Date;
}

const waitlistEntrySchema = new Schema<IWaitlistEntry>(
  {
    giveaway: { type: Schema.Types.ObjectId, ref: 'Giveaway', required: true, index: true },

    claimantName: { type: String, default: 'Sprinkl Claimant', trim: true, maxlength: 120 },
    claimantContact: {
      email: { type: String, trim: true, lowercase: true },
      phone: { type: String, trim: true },
    },

    currency: { type: String, enum: ['NGN', 'USDT', 'AIRTIME'], required: true },

    destination: {
      bankCode: { type: String, trim: true },
      bankName: { type: String, trim: true },
      accountNumber: { type: String, trim: true },
      resolvedAccountName: { type: String, trim: true },

      chain: { type: String, enum: ['TRC20', 'BEP20', null], default: null },
      walletAddress: { type: String, trim: true },

      phoneNumber: { type: String, trim: true },
      network: { type: String, trim: true },

      normalized: { type: String, required: true },
    },

    status: {
      type: String,
      enum: ['waiting', 'promoted', 'expired'],
      default: 'waiting',
      index: true,
    },

    promotedClaim: { type: Schema.Types.ObjectId, ref: 'Claim' },
    promotedAt: { type: Date },

    meta: {
      ipAddress: { type: String },
      userAgent: { type: String },
      deviceFingerprint: { type: String },
      captchaVerified: { type: Boolean, default: false },
      otpVerified: { type: Boolean, default: false },
    },
  },
  { timestamps: true }
);

// Prevent duplicate waitlist entries for the same destination on a giveaway
waitlistEntrySchema.index({ giveaway: 1, 'destination.normalized': 1 }, { unique: true });
// Fast FIFO lookup for auto-promoting the next waiting entry
waitlistEntrySchema.index({ giveaway: 1, status: 1, createdAt: 1 });
waitlistEntrySchema.index({ giveaway: 1, 'meta.deviceFingerprint': 1 });

export default model<IWaitlistEntry>('WaitlistEntry', waitlistEntrySchema);
