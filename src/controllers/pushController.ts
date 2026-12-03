import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import PushSubscription from '../models/PushSubscription';
import User from '../models/User';
import Admin from '../models/Admin';
import PushService from '../services/pushService';
import EmailService from '../services/emailService';
import { AuthRequest } from '../middleware/auth';

const subscribeSchema = z.object({
  endpoint: z.string().url(),
  keys: z.object({
    p256dh: z.string().min(10),
    auth: z.string().min(5),
  }),
});

const announcementSchema = z.object({
  channels: z.enum(['both', 'push', 'email']).default('both'),
  testOnly: z.boolean().optional().default(false),
  subject: z.string().trim().min(3).max(150),
  headline: z.string().trim().min(3).max(150),
  badge: z.string().trim().max(60).optional(),
  body: z.string().trim().min(10).max(4000),
  highlights: z.array(z.string().trim().min(1).max(200)).max(8).optional(),
  ctaText: z.string().trim().max(60).optional(),
  ctaUrl: z.string().trim().max(300).optional(),
});

/**
 * Helper to optionally extract user/admin identity from Bearer token without failing guests
 */
async function resolveOptionalActor(req: Request): Promise<{ userId: any; role: 'user' | 'admin' | 'guest' }> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return { userId: null, role: 'guest' };
    }
    const token = authHeader.slice(7).trim();
    const secret = process.env.JWT_SECRET;
    if (!token || !secret) return { userId: null, role: 'guest' };

    const decoded: any = jwt.verify(token, secret);
    const id = decoded?.userId || decoded?.id || decoded?._id;
    if (!id) return { userId: null, role: 'guest' };

    const admin = await Admin.findById(id).select('_id');
    if (admin) return { userId: admin._id, role: 'admin' };

    const user = await User.findById(id).select('_id role');
    if (user) {
      return { userId: user._id, role: (user as any).role === 'admin' ? 'admin' : 'user' };
    }
  } catch {
    // Ignore expired/invalid tokens for public subscription
  }
  return { userId: null, role: 'guest' };
}

/**
 * GET /api/push/vapid-public-key
 */
export const getVapidPublicKey = (req: Request, res: Response) => {
  const publicKey = PushService.getPublicKey();
  return res.json({
    enabled: Boolean(publicKey),
    publicKey: publicKey || null,
  });
};

/**
 * POST /api/push/subscribe
 * Saves or updates a browser / PWA push subscription.
 */
export const subscribePush = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = subscribeSchema.parse(req.body);
    const actor = await resolveOptionalActor(req);

    const update: any = {
      keys: data.keys,
      userAgent: (req.get('user-agent') || '').slice(0, 300),
      lastUsedAt: new Date(),
    };
    if (actor.userId) {
      update.user = actor.userId;
      update.role = actor.role;
    }

    await PushSubscription.findOneAndUpdate(
      { endpoint: data.endpoint },
      {
        $set: update,
        $setOnInsert: {
          endpoint: data.endpoint,
          ...(!actor.userId ? { user: null, role: 'guest' } : {}),
        },
      },
      { upsert: true, new: true }
    );

    return res.status(201).json({
      success: true,
      message: 'Push notifications enabled for this device!',
    });
  } catch (err: any) {
    if (err.name === 'ZodError') {
      return res.status(400).json({ error: 'Invalid push subscription payload.' });
    }
    next(err);
  }
};

/**
 * POST /api/push/unsubscribe
 */
export const unsubscribePush = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
    if (!endpoint) {
      return res.status(400).json({ error: 'Subscription endpoint is required.' });
    }
    await PushSubscription.deleteOne({ endpoint });
    return res.json({ success: true, message: 'Push notifications disabled for this device.' });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/admin/push/stats
 */
export const getAdminPushStats = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const [totalSubs, userSubs, adminSubs, guestSubs, totalUsers] = await Promise.all([
      PushSubscription.countDocuments({}),
      PushSubscription.countDocuments({ role: 'user' }),
      PushSubscription.countDocuments({ role: 'admin' }),
      PushSubscription.countDocuments({ role: 'guest' }),
      User.countDocuments({ email: { $exists: true, $ne: '' } }),
    ]);

    return res.json({
      pushEnabled: PushService.isEnabled(),
      subscribers: {
        total: totalSubs,
        users: userSubs,
        admins: adminSubs,
        guests: guestSubs,
      },
      emailRecipients: totalUsers,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/admin/announcements/send
 * Broadcasts a New Feature Announcement via Web Push (PWA + browser) and/or branded Email.
 */
export const sendFeatureAnnouncement = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const data = announcementSchema.parse(req.body);
    const adminActor = req.admin || req.user;

    let pushResult = { sent: 0, failed: 0, removed: 0 };
    let emailResult = { sent: 0, failed: 0, totalTargets: 0 };

    // 1. Web Push / PWA Notification Dispatch
    if (data.channels === 'both' || data.channels === 'push') {
      const pushPayload = {
        title: data.headline,
        body: data.body.length > 160 ? `${data.body.slice(0, 157)}...` : data.body,
        url: data.ctaUrl || '/dashboard/create',
        tag: `sprinkl-feature-${Date.now()}`,
      };

      if (data.testOnly && adminActor?._id) {
        pushResult = await PushService.sendToUser(adminActor._id, pushPayload);
      } else {
        pushResult = await PushService.broadcastToAll(pushPayload);
      }
    }

    // 2. Branded Feature Announcement Email Dispatch
    if (data.channels === 'both' || data.channels === 'email') {
      let recipients: Array<{ email: string; fullName?: string }> = [];

      if (data.testOnly) {
        if (adminActor?.email) {
          recipients = [{ email: adminActor.email, fullName: adminActor.fullName || 'Admin' }];
        }
      } else {
        const users = await User.find({ email: { $exists: true, $ne: '' } })
          .select('email fullName')
          .lean();
        const seen = new Set<string>();
        for (const u of users) {
          const email = (u.email || '').trim().toLowerCase();
          if (email && !seen.has(email)) {
            seen.add(email);
            recipients.push({ email, fullName: u.fullName });
          }
        }
      }

      emailResult.totalTargets = recipients.length;

      // Send in small sequential batches of 5 to respect Resend API throughput
      const BATCH_SIZE = 5;
      for (let i = 0; i < recipients.length; i += BATCH_SIZE) {
        const batch = recipients.slice(i, i + BATCH_SIZE);
        const results = await Promise.allSettled(
          batch.map((r) =>
            EmailService.sendFeatureAnnouncementEmail({
              email: r.email,
              fullName: r.fullName,
              subject: data.subject,
              headline: data.headline,
              badge: data.badge,
              body: data.body,
              highlights: data.highlights,
              ctaText: data.ctaText,
              ctaUrl: data.ctaUrl,
            })
          )
        );
        for (const r of results) {
          if (r.status === 'fulfilled' && r.value?.success) {
            emailResult.sent += 1;
          } else {
            emailResult.failed += 1;
          }
        }
        if (i + BATCH_SIZE < recipients.length) {
          await new Promise((resolve) => setTimeout(resolve, 350));
        }
      }
    }

    return res.json({
      success: true,
      testOnly: data.testOnly,
      message: data.testOnly
        ? 'Test announcement sent to your admin email / device!'
        : 'Feature announcement dispatched!',
      push: pushResult,
      email: emailResult,
    });
  } catch (err: any) {
    if (err.name === 'ZodError') {
      return res.status(400).json({ error: err.errors[0].message });
    }
    next(err);
  }
};
