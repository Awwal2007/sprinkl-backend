import rateLimit from 'express-rate-limit';
import crypto from 'crypto';
import { Request } from 'express';
import { getClientIp, isLocalOrPrivateIp } from '../utils/ipHelper';

let warnedLoopbackInProd = false;

export function getSafeNetworkKey(req: Request): string {
  const ip = getClientIp(req);
  if (!ip || isLocalOrPrivateIp(ip)) {
    if (process.env.NODE_ENV === 'production' && !warnedLoopbackInProd) {
      warnedLoopbackInProd = true;
      console.warn(
        '[RateLimiter] Client IP resolved to loopback/private address in production. Ensure Nginx forwards X-Real-IP and X-Forwarded-For headers.'
      );
    }
    return 'local';
  }
  return ip;
}

export function getDeviceIdentifier(req: Request): string {
  const fp = req.body && typeof req.body.deviceFingerprint === 'string' ? req.body.deviceFingerprint.trim() : '';
  if (fp) return fp.slice(0, 64);

  const ua = String(req.headers['user-agent'] || '');
  const lang = String(req.headers['accept-language'] || '');
  return crypto.createHash('sha256').update(`${ua}|${lang}`).digest('hex').slice(0, 16);
}

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: Request) => {
    const net = getSafeNetworkKey(req);
    if (net === 'local') {
      const email = req.body && typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      return `local:${email || getDeviceIdentifier(req)}`;
    }
    return net;
  },
  message: { error: 'Too many authentication attempts. Please try again later.' },
});

/**
 * Per-device claim limiter.
 * Scopes attempts by (network IP + deviceFingerprint + giveaway slug) so multiple legitimate
 * claimants behind shared Wi-Fi, mobile CGNAT, or a proxy without forwarded IP headers never block each other.
 */
export const claimLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: Request) => {
    const net = getSafeNetworkKey(req);
    const device = getDeviceIdentifier(req);
    const slug = req.params?.slug || (req.body && req.body.slug) || 'global';
    return `${net}:${device}:${slug}`;
  },
  message: { error: 'Too many claim attempts for this giveaway from your device. Please try again in 15 minutes.' },
});

/**
 * Broad network-level flood guard for giveaway claims (public IPs only).
 * Allows up to 60 attempts per 15 min from a single public IP (accommodating shared Wi-Fi / CGNAT)
 * and skips local/private proxy IPs so a reverse proxy misconfiguration never locks out all users globally.
 */
export const claimNetworkLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req: Request) => getSafeNetworkKey(req) === 'local',
  keyGenerator: (req: Request) => {
    const net = getSafeNetworkKey(req);
    const slug = req.params?.slug || (req.body && req.body.slug) || 'global';
    return `${net}:${slug}`;
  },
  message: { error: 'Too many claim attempts for this giveaway from your network. Please try again in 15 minutes.' },
});
