import webpush from 'web-push';
import { Types } from 'mongoose';
import PushSubscription, { IPushSubscription } from '../models/PushSubscription';

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  icon?: string;
  badge?: string;
}

class PushService {
  private configured = false;

  constructor() {
    this.initVapid();
  }

  private initVapid() {
    const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
    const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
    const subject = process.env.VAPID_SUBJECT?.trim() || 'mailto:support@sprinkl.biz';

    if (publicKey && privateKey) {
      try {
        webpush.setVapidDetails(subject, publicKey, privateKey);
        this.configured = true;
        console.log('[PushService] Web Push VAPID details initialized successfully.');
      } catch (err: any) {
        console.error('[PushService] Invalid VAPID keys:', err.message);
        this.configured = false;
      }
    } else {
      console.warn('[PushService] VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY not set — Web Push disabled until configured.');
    }
  }

  public isEnabled(): boolean {
    if (!this.configured && process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
      this.initVapid();
    }
    return this.configured;
  }

  public getPublicKey(): string | null {
    return this.isEnabled() ? process.env.VAPID_PUBLIC_KEY!.trim() : null;
  }

  private async dispatchToSubscriptions(
    subscriptions: IPushSubscription[],
    payload: PushPayload
  ): Promise<{ sent: number; failed: number; removed: number }> {
    if (!this.isEnabled() || subscriptions.length === 0) {
      return { sent: 0, failed: 0, removed: 0 };
    }

    const message = JSON.stringify({
      title: payload.title,
      body: payload.body,
      url: payload.url || '/dashboard',
      tag: payload.tag || 'sprinkl-notification',
      icon: payload.icon || '/favicon-192x192.png',
      badge: payload.badge || '/favicon-192x192.png',
    });

    let sent = 0;
    let failed = 0;
    let removed = 0;

    await Promise.allSettled(
      subscriptions.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: {
                p256dh: sub.keys.p256dh,
                auth: sub.keys.auth,
              },
            },
            message
          );
          sent += 1;
        } catch (err: any) {
          failed += 1;
          const statusCode = err?.statusCode;
          // Auto-prune dead or revoked browser subscriptions
          if (statusCode === 404 || statusCode === 410) {
            await PushSubscription.deleteOne({ _id: sub._id }).catch(() => {});
            removed += 1;
          } else {
            console.warn(`[PushService] Failed sending to ${sub._id}:`, err?.message || err);
          }
        }
      })
    );

    return { sent, failed, removed };
  }

  public async sendToUser(userId: Types.ObjectId | string, payload: PushPayload) {
    if (!this.isEnabled()) return { sent: 0, failed: 0, removed: 0 };
    const subs = await PushSubscription.find({ user: userId });
    return this.dispatchToSubscriptions(subs, payload);
  }

  public async sendToAdmins(payload: PushPayload) {
    if (!this.isEnabled()) return { sent: 0, failed: 0, removed: 0 };
    const subs = await PushSubscription.find({ role: 'admin' });
    return this.dispatchToSubscriptions(subs, payload);
  }

  public async broadcastToAll(payload: PushPayload) {
    if (!this.isEnabled()) return { sent: 0, failed: 0, removed: 0 };
    const subs = await PushSubscription.find({});
    return this.dispatchToSubscriptions(subs, payload);
  }
}

export default new PushService();
