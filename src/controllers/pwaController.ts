import { Response, NextFunction } from 'express';
import { AuthRequest } from '../middleware/auth';
import PwaInstall from '../models/PwaInstall';
import securityService from '../services/securityService';
import { getClientIp } from '../utils/ipHelper';

/**
 * POST /api/pwa/track-install
 * Records a new PWA installation or updates launch activity / links user account.
 */
export const trackPwaInstall = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const {
      deviceId,
      installSource = 'native_prompt',
      screenResolution,
      event = 'install',
    } = req.body || {};

    const cleanDeviceId = typeof deviceId === 'string' ? deviceId.trim().slice(0, 128) : '';
    if (!cleanDeviceId || cleanDeviceId.length < 6) {
      return res.status(400).json({ error: 'Valid deviceId is required' });
    }

    const validSources = ['native_prompt', 'ios_guide', 'standalone_launch', 'navbar_button'];
    const safeSource = validSources.includes(installSource) ? installSource : 'native_prompt';

    const ua = String(req.headers['user-agent'] || '');
    const { browser, os, device } = securityService.parseUserAgent(ua);
    const ip = getClientIp(req) || securityService.getClientIp(req);
    const geo = securityService.getLocationFromIp(ip);

    const platform = os.includes('iOS') || os.includes('iPadOS')
      ? 'iOS'
      : os.includes('Android')
      ? 'Android'
      : os.includes('Windows')
      ? 'Windows'
      : os.includes('macOS')
      ? 'macOS'
      : os.includes('Linux')
      ? 'Linux'
      : 'Other';

    const authUser: any = req.admin || req.user || null;
    const now = new Date();

    const updateFields: Record<string, any> = {
      browser,
      os,
      platform,
      device: device === 'Tablet' ? 'Tablet' : device === 'Mobile' ? 'Mobile' : 'Desktop',
      userAgent: ua.slice(0, 500),
      ip,
      city: geo.city,
      country: geo.country,
      countryCode: geo.countryCode,
      lastOpenedAt: now,
    };

    if (typeof screenResolution === 'string' && screenResolution.trim()) {
      updateFields.screenResolution = screenResolution.trim().slice(0, 32);
    }

    if (authUser && authUser._id) {
      updateFields.user = authUser._id;
      if (authUser.fullName) updateFields.userName = authUser.fullName;
      if (authUser.email) updateFields.userEmail = authUser.email;
    }

    const updateDoc: Record<string, any> = {
      $set: updateFields,
      $setOnInsert: {
        deviceId: cleanDeviceId,
        installSource: safeSource,
        installedAt: now,
      },
    };

    if (event === 'launch') {
      // On upsert, MongoDB initializes missing numeric fields to 0 before applying $inc -> 1
      updateDoc.$inc = { launchCount: 1 };
    } else {
      updateDoc.$setOnInsert.launchCount = 1;
    }

    const record = await PwaInstall.findOneAndUpdate(
      { deviceId: cleanDeviceId },
      updateDoc,
      { upsert: true, new: true, setDefaultsOnInsert: false }
    );

    return res.status(200).json({
      success: true,
      id: record._id,
      launchCount: record.launchCount,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/admin/pwa-installs
 * Returns paginated PWA install records and aggregate KPI analytics for admins.
 */
export const getAdminPwaInstalls = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '20'), 10) || 20));
    const search = String(req.query.search || '').trim();
    const deviceFilter = String(req.query.device || 'all').trim();
    const userType = String(req.query.userType || 'all').trim();

    const filter: Record<string, any> = {};

    if (deviceFilter && deviceFilter !== 'all' && ['Mobile', 'Desktop', 'Tablet'].includes(deviceFilter)) {
      filter.device = deviceFilter;
    }

    if (userType === 'registered') {
      filter.user = { $ne: null };
    } else if (userType === 'guest') {
      filter.user = null;
    }

    if (search) {
      const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [
        { userName: regex },
        { userEmail: regex },
        { os: regex },
        { browser: regex },
        { platform: regex },
        { city: regex },
        { country: regex },
        { ip: regex },
      ];
    }

    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const twentyFourHoursAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    const [
      totalFiltered,
      installs,
      totalInstalls,
      registeredUsersCount,
      installsToday,
      installsThisWeek,
      activeLast24h,
      deviceAgg,
      platformAgg,
    ] = await Promise.all([
      PwaInstall.countDocuments(filter),
      PwaInstall.find(filter)
        .populate('user', 'fullName email role isOnline lastActiveAt')
        .sort({ installedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      PwaInstall.countDocuments({}),
      PwaInstall.countDocuments({ user: { $ne: null } }),
      PwaInstall.countDocuments({ installedAt: { $gte: startOfToday } }),
      PwaInstall.countDocuments({ installedAt: { $gte: sevenDaysAgo } }),
      PwaInstall.countDocuments({ lastOpenedAt: { $gte: twentyFourHoursAgo } }),
      PwaInstall.aggregate([{ $group: { _id: '$device', count: { $sum: 1 } } }]),
      PwaInstall.aggregate([
        { $group: { _id: '$platform', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ]),
    ]);

    const byDevice: Record<string, number> = { Mobile: 0, Desktop: 0, Tablet: 0 };
    for (const row of deviceAgg) {
      if (row._id && row._id in byDevice) {
        byDevice[row._id] = row.count;
      }
    }

    const byPlatform = platformAgg.map((row: any) => ({
      name: row._id || 'Other',
      count: row.count,
    }));

    return res.json({
      installs,
      stats: {
        totalInstalls,
        registeredUsersCount,
        guestInstallsCount: Math.max(0, totalInstalls - registeredUsersCount),
        installsToday,
        installsThisWeek,
        activeLast24h,
        byDevice,
        byPlatform,
      },
      pagination: {
        page,
        limit,
        total: totalFiltered,
        totalPages: Math.max(1, Math.ceil(totalFiltered / limit)),
      },
    });
  } catch (err) {
    next(err);
  }
};
