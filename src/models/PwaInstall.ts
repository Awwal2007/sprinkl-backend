import mongoose, { Document, Schema, Types } from 'mongoose';

export interface IPwaInstall extends Document {
  deviceId: string;
  user?: Types.ObjectId | null;
  userName?: string;
  userEmail?: string;
  installSource: 'native_prompt' | 'ios_guide' | 'standalone_launch' | 'navbar_button';
  platform: string;
  device: 'Mobile' | 'Tablet' | 'Desktop';
  browser: string;
  os: string;
  userAgent?: string;
  ip?: string;
  city?: string;
  country?: string;
  countryCode?: string;
  screenResolution?: string;
  launchCount: number;
  installedAt: Date;
  lastOpenedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const pwaInstallSchema = new Schema<IPwaInstall>(
  {
    deviceId: {
      type: String,
      required: true,
      unique: true,
      index: true,
      trim: true,
    },
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    userName: { type: String, trim: true },
    userEmail: { type: String, trim: true, lowercase: true },
    installSource: {
      type: String,
      enum: ['native_prompt', 'ios_guide', 'standalone_launch', 'navbar_button'],
      default: 'native_prompt',
    },
    platform: { type: String, default: 'Unknown' },
    device: {
      type: String,
      enum: ['Mobile', 'Tablet', 'Desktop'],
      default: 'Mobile',
      index: true,
    },
    browser: { type: String, default: 'Unknown Browser' },
    os: { type: String, default: 'Unknown OS', index: true },
    userAgent: { type: String },
    ip: { type: String },
    city: { type: String, default: 'Unknown' },
    country: { type: String, default: 'Unknown' },
    countryCode: { type: String, default: 'XX' },
    screenResolution: { type: String },
    launchCount: { type: Number, default: 1, min: 1 },
    installedAt: { type: Date, default: Date.now, index: true },
    lastOpenedAt: { type: Date, default: Date.now, index: true },
  },
  { timestamps: true }
);

pwaInstallSchema.index({ installedAt: -1 });
pwaInstallSchema.index({ lastOpenedAt: -1 });

export default mongoose.model<IPwaInstall>('PwaInstall', pwaInstallSchema);
