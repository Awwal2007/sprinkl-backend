import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import errorHandler from './middleware/errorHandler';
import { authenticateToken, requireAdmin } from './middleware/auth';

import authRoutes from './routes/authRoutes';
import walletRoutes from './routes/walletRoutes';
import giveawayRoutes from './routes/giveawayRoutes';
import claimRoutes from './routes/claimRoutes';
import webhookRoutes from './routes/webhookRoutes';
import adminRoutes from './routes/adminRoutes';
import supportRoutes from './routes/supportRoutes';
import pwaRoutes from './routes/pwaRoutes';
import feedbackRoutes from './routes/feedbackRoutes';
import pushRoutes from './routes/pushRoutes';

const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(
  helmet({
    contentSecurityPolicy: false, // Handled per-environment/CDN
    crossOriginEmbedderPolicy: false,
    hsts: {
      maxAge: 31536000,
      includeSubDomains: true,
      preload: true,
    },
    frameguard: { action: 'deny' },
  })
);
app.use(
  cors({
    origin:
      process.env.NODE_ENV === 'production'
        ? ['https://sprinkl.biz', 'https://www.sprinkl.biz']
        : [
            'https://sprinkl.biz',
            'https://www.sprinkl.biz',
            'http://localhost:5173',
            'http://localhost:3000',
            'http://127.0.0.1:5173',
            'http://127.0.0.1:3000',
          ],
    credentials: true,
  })
);

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

app.get('/', (req, res) => {
  res.send("Welcome to Sprinkl Api V1.00");
});

app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'Sprinkl API (TypeScript)',
    domain: process.env.DOMAIN || 'https://sprinkl.biz',
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/health/providers', authenticateToken as any, requireAdmin as any, async (req, res) => {
  const flwSecret = process.env.FLUTTERWAVE_SECRET_KEY;
  let flwStatus: any = {
    configured: !!flwSecret,
    mode: flwSecret?.startsWith('FLWSECK_LIVE') ? 'LIVE' : flwSecret ? 'TEST' : 'NOT_CONFIGURED',
  };

  if (flwSecret) {
    try {
      const axios = (await import('axios')).default;
      const resp = await axios.get('https://api.flutterwave.com/v3/banks/NG', {
        headers: { Authorization: `Bearer ${flwSecret}` },
        timeout: 7000,
      });
      if (resp.data && resp.data.status === 'success') {
        flwStatus = {
          ...flwStatus,
          status: 'CONNECTED',
          message: 'Flutterwave API key is valid and successfully connected.',
          banksCount: resp.data.data?.length || 0,
        };
      } else {
        flwStatus = {
          ...flwStatus,
          status: 'WARNING',
          message: resp.data?.message || 'Flutterwave returned non-success status',
        };
      }
    } catch (err: any) {
      flwStatus = {
        ...flwStatus,
        status: 'DISCONNECTED',
        error: err.response?.data?.message || err.message,
      };
    }
  } else {
    flwStatus = {
      ...flwStatus,
      status: 'NOT_CONFIGURED',
      error: 'FLUTTERWAVE_SECRET_KEY is not set in environment variables',
    };
  }

  const mongoose = (await import('mongoose')).default;
  const dbStatus = mongoose.connection.readyState === 1 ? 'CONNECTED' : 'DISCONNECTED';

  let outboundIp = 'Unknown';
  try {
    const axios = (await import('axios')).default;
    const ipRes = await axios.get('https://api.ipify.org?format=json', { timeout: 3500 });
    outboundIp = ipRes.data?.ip || 'Unknown';
  } catch {}

  res.json({
    serverTime: new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development',
    serverOutboundIp: outboundIp,
    flutterwaveIpWhitelistGuide: `Add ${outboundIp} (or 0.0.0.0) in Flutterwave Dashboard -> Settings -> Whitelisted IP addresses`,
    database: {
      status: dbStatus,
    },
    flutterwave: flwStatus,
    crypto: {
      tron: {
        configured: !!process.env.TRON_HOT_WALLET_ADDRESS,
        address: process.env.TRON_HOT_WALLET_ADDRESS ? `${process.env.TRON_HOT_WALLET_ADDRESS.slice(0, 6)}...` : null,
      },
      bep20: {
        supported: true,
      },
    },
    webhook: {
      url: `${process.env.DOMAIN || 'https://www.sprinkl.biz'}/api/webhooks/flutterwave`,
      secretHashConfigured: !!process.env.FLUTTERWAVE_SECRET_HASH,
    },
  });
});

app.use('/api/auth', authRoutes);
app.use('/api/wallet', walletRoutes);
app.use('/api/giveaways', giveawayRoutes);
app.use('/api/g', claimRoutes);
app.use('/api/webhooks', webhookRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/support', supportRoutes);
app.use('/api/pwa', pwaRoutes);
app.use('/api/feedback', feedbackRoutes);
app.use('/api/push', pushRoutes);

app.use(errorHandler);

export default app;
