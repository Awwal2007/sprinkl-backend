import { Router } from 'express';
import * as pushController from '../controllers/pushController';
import { optionalAuth } from '../middleware/auth';

const router = Router();

router.get('/vapid-public-key', pushController.getVapidPublicKey);
router.post('/subscribe', optionalAuth as any, pushController.subscribePush as any);
router.post('/unsubscribe', pushController.unsubscribePush);

export default router;
