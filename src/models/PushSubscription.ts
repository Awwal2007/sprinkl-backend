import { Schema, model, Document, Types } from 'mongoose';

export interface IPushSubscription extends Document {
  _id: Types.ObjectId;
  user?: Types.ObjectId | null;
  role: 'user' | 'admin' | 'guest';
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  userAgent?: string;
  lastUsedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const pushSubscriptionSchema = new Schema<IPushSubscription>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    role: { type: String, enum: ['user', 'admin', 'guest'], default: 'guest', index: true },
    endpoint: { type: String, required: true, unique: true, trim: true },
    keys: {
      p256dh: { type: String, required: true },
      auth: { type: String, required: true },
    },
    userAgent: { type: String, trim: true, maxlength: 300 },
    lastUsedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

pushSubscriptionSchema.index({ user: 1, role: 1 });

export default model<IPushSubscription>('PushSubscription', pushSubscriptionSchema);
