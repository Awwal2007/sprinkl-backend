const { getClientIp } = require('../../dist/controllers/claimController');
const { getSafeNetworkKey, getDeviceIdentifier, claimLimiter, claimNetworkLimiter } = require('../../dist/middleware/rateLimiter');
const express = require('express');
const request = require('supertest');

describe('Client IP Extraction & Anti-Duplicate Normalization', () => {
  it('should extract client IP from x-forwarded-for header (first IP in list)', () => {
    const req = {
      headers: {
        'x-forwarded-for': '198.51.100.25, 10.0.0.1, 10.0.0.2',
      },
      socket: {},
    };

    expect(getClientIp(req)).toBe('198.51.100.25');
  });

  it('should extract client IP from cf-connecting-ip (Cloudflare)', () => {
    const req = {
      headers: {
        'cf-connecting-ip': '203.0.113.42',
      },
      socket: {},
    };

    expect(getClientIp(req)).toBe('203.0.113.42');
  });

  it('should strip IPv6-mapped IPv4 prefix (::ffff:)', () => {
    const req = {
      headers: {},
      ip: '::ffff:192.0.2.1',
      socket: {},
    };

    expect(getClientIp(req)).toBe('192.0.2.1');
  });

  it('should fallback to direct socket address if no proxy headers', () => {
    const req = {
      headers: {},
      socket: { remoteAddress: '203.0.113.99' },
    };

    expect(getClientIp(req)).toBe('203.0.113.99');
  });

  it('should scope rate-limiter keys per giveaway slug and IP', () => {
    const reqGiveaway1 = {
      headers: { 'x-forwarded-for': '198.51.100.25' },
      params: { slug: 'giveaway-one' },
      socket: {},
    };
    const reqGiveaway2 = {
      headers: { 'x-forwarded-for': '198.51.100.25' },
      params: { slug: 'giveaway-two' },
      socket: {},
    };

    const key1 = `${getClientIp(reqGiveaway1)}:${reqGiveaway1.params.slug}`;
    const key2 = `${getClientIp(reqGiveaway2)}:${reqGiveaway2.params.slug}`;

    expect(key1).toBe('198.51.100.25:giveaway-one');
    expect(key2).toBe('198.51.100.25:giveaway-two');
    expect(key1).not.toBe(key2);
  });

  it('should isolate claimLimiter by deviceFingerprint when behind loopback or shared IP', async () => {
    const app = express();
    app.use(express.json());
    app.post('/g/:slug/claim', claimNetworkLimiter, claimLimiter, (req, res) => res.status(200).json({ ok: true }));

    // 10 distinct devices behind the same 127.0.0.1 proxy IP (or shared CGNAT IP) should ALL succeed
    for (let i = 1; i <= 12; i++) {
      const res = await request(app)
        .post('/g/ten-slot-drop/claim')
        .set('x-forwarded-for', '198.51.100.77')
        .send({ deviceFingerprint: `hw_device_${i}` });
      expect(res.status).toBe(200);
    }

    // Also verify loopback proxy IP (127.0.0.1) does not block different devices globally
    for (let i = 1; i <= 12; i++) {
      const res = await request(app)
        .post('/g/loopback-drop/claim')
        .send({ deviceFingerprint: `hw_local_device_${i}` });
      expect(res.status).toBe(200);
    }
  });

  it('should return safe network key and deterministic device identifier fallback', () => {
    expect(getSafeNetworkKey({ headers: {}, socket: { remoteAddress: '127.0.0.1' } })).toBe('local');
    expect(getSafeNetworkKey({ headers: { 'x-real-ip': '203.0.113.55' }, socket: {} })).toBe('203.0.113.55');
    expect(getDeviceIdentifier({ headers: {}, body: { deviceFingerprint: 'hw_abc123' } })).toBe('hw_abc123');
    expect(getDeviceIdentifier({ headers: { 'user-agent': 'TestUA' }, body: {} })).toHaveLength(16);
  });
});
