import { Router } from 'express';
import * as pushController from '../controllers/pushController';

const router = Router();

router.get('/vapid-public-key', pushController.getVapidPublicKey);
router.post('/subscribe', pushController.subscribePush);
router.post('/unsubscribe', pushController.unsubscribePush);

export default router;
