import { Router } from 'express';
import * as feedbackController from '../controllers/feedbackController';
import { claimLimiter } from '../middleware/rateLimiter';

const router = Router();

router.get('/public', feedbackController.getPublicTestimonials);
router.get('/claim/:claimId', feedbackController.getClaimFeedbackStatus);
router.post('/', claimLimiter, feedbackController.submitClaimFeedback);

export default router;
