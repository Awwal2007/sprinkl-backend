import { Schema, model, Document, Types } from 'mongoose';

export type GiveawayStatus =
  | 'draft'
  | 'active'
  | 'paused'
  | 'completed'
  | 'expired'
  | 'cancelled';

export interface IGiveawayTier {
  label: string;
  startRank: number;
  endRank: number;
  slots: number;
  amount: number; // Smallest unit (kobo for NGN/AIRTIME, micro-USDT for USDT)
}

export interface IFreedSlot {
  rank: number;
  amount: number;
  tierLabel?: string;
}

export interface IGiveawaySettings {
  restrictFirstTimeClaimantsOnly?: boolean;
  requirePhoneOtp?: boolean;
  successMessage?: string;
}

export interface IGiveawayStats {
  totalDistributed: number;
  failedClaimAttempts: number;
}

export interface IGiveaway extends Document {
  _id: Types.ObjectId;
  host: Types.ObjectId;
  title: string;
  description?: string;
  coverImageUrl?: string;
  slug: string;
  currency: 'NGN' | 'USDT' | 'AIRTIME';
  chain?: 'TRC20' | 'BEP20' | null;
  payoutMode: 'fixed' | 'tiered';
  tiers?: IGiveawayTier[];
  amountPerRecipient: number;
  totalSlots: number;
  slotsClaimed: number;
  nextRank: number;
  freedSlots: IFreedSlot[];
  totalReservedAmount: number;
  platformFee: number;
  status: GiveawayStatus;
  fundsReleased?: boolean;
  startsAt?: Date | null;
  expiresAt?: Date | null;
  settings?: IGiveawaySettings;
  stats: IGiveawayStats;
  slotsRemaining: number;
  createdAt: Date;
  updatedAt: Date;
}

const giveawaySchema = new Schema<IGiveaway>(
  {
    host: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },

    title: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, trim: true, maxlength: 2000 },
    coverImageUrl: { type: String, trim: true },

    slug: { type: String, required: true, unique: true, index: true },

    currency: { type: String, enum: ['NGN', 'USDT', 'AIRTIME'], required: true },
    chain: { type: String, enum: ['TRC20', 'BEP20', null], default: null },

    payoutMode: { type: String, enum: ['fixed', 'tiered'], default: 'fixed' },
    tiers: [
      {
        label: { type: String, required: true, trim: true, maxlength: 60 },
        startRank: { type: Number, required: true, min: 1 },
        endRank: { type: Number, required: true, min: 1 },
        slots: { type: Number, required: true, min: 1 },
        amount: { type: Number, required: true, min: 1 },
      },
    ],

    amountPerRecipient: { type: Number, required: true, min: 1 },
    totalSlots: { type: Number, required: true, min: 1 },
    slotsClaimed: { type: Number, default: 0, min: 0 },
    nextRank: { type: Number, default: 1, min: 1 },
    freedSlots: [
      {
        rank: { type: Number, required: true, min: 1 },
        amount: { type: Number, required: true, min: 1 },
        tierLabel: { type: String, trim: true },
      },
    ],

    totalReservedAmount: { type: Number, required: true },
    platformFee: { type: Number, default: 0 },

    status: {
      type: String,
      enum: ['draft', 'active', 'paused', 'completed', 'expired', 'cancelled'],
      default: 'active',
      index: true,
    },

    fundsReleased: { type: Boolean, default: false },

    startsAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },

    settings: {
      restrictFirstTimeClaimantsOnly: { type: Boolean, default: false },
      requirePhoneOtp: { type: Boolean, default: false },
      successMessage: { type: String, trim: true, maxlength: 300 },
    },

    stats: {
      totalDistributed: { type: Number, default: 0 },
      failedClaimAttempts: { type: Number, default: 0 },
    },
  },
  { timestamps: true }
);

giveawaySchema.index({ host: 1, status: 1, createdAt: -1 });

giveawaySchema.pre('validate', function (next) {
  if (this.slotsClaimed > this.totalSlots) {
    return next(new Error('slotsClaimed cannot exceed totalSlots'));
  }
  next();
});

giveawaySchema.virtual('slotsRemaining').get(function () {
  return this.totalSlots - this.slotsClaimed;
});

giveawaySchema.set('toJSON', { virtuals: true });

export default model<IGiveaway>('Giveaway', giveawaySchema);
