import { Schema, model, Document, Types } from 'mongoose';

export type FeedbackStatus = 'pending' | 'approved' | 'rejected';

export interface IFeedback extends Document {
  _id: Types.ObjectId;
  claim: Types.ObjectId;
  giveaway?: Types.ObjectId;
  authorName: string;
  authorHandle?: string;
  rating: number;
  message: string;
  amountReceived?: number;
  currency?: 'NGN' | 'USDT' | 'AIRTIME';
  giveawayTitle?: string;
  status: FeedbackStatus;
  featured: boolean;
  reviewedBy?: Types.ObjectId;
  reviewedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const feedbackSchema = new Schema<IFeedback>(
  {
    claim: { type: Schema.Types.ObjectId, ref: 'Claim', required: true, unique: true, index: true },
    giveaway: { type: Schema.Types.ObjectId, ref: 'Giveaway', index: true },

    authorName: { type: String, required: true, trim: true, maxlength: 80 },
    authorHandle: { type: String, trim: true, maxlength: 60 },

    rating: { type: Number, required: true, min: 1, max: 5 },
    message: { type: String, required: true, trim: true, minlength: 10, maxlength: 500 },

    amountReceived: { type: Number },
    currency: { type: String, enum: ['NGN', 'USDT', 'AIRTIME'] },
    giveawayTitle: { type: String, trim: true, maxlength: 120 },

    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected'],
      default: 'pending',
      index: true,
    },
    featured: { type: Boolean, default: false },

    reviewedBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
    reviewedAt: { type: Date },
  },
  { timestamps: true }
);

feedbackSchema.index({ status: 1, featured: -1, reviewedAt: -1, createdAt: -1 });

export default model<IFeedback>('Feedback', feedbackSchema);
