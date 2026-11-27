import { Router } from 'express';
import { trackPwaInstall } from '../controllers/pwaController';
import { optionalAuth } from '../middleware/auth';

const router = Router();

// Public/optional-auth endpoint to record PWA installations & standalone launches
router.post('/track-install', optionalAuth as any, trackPwaInstall);

export default router;
