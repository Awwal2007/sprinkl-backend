import { Router } from 'express';
import * as adminController from '../controllers/adminController';
import * as supportController from '../controllers/supportController';
import * as pwaController from '../controllers/pwaController';
import * as feedbackController from '../controllers/feedbackController';
import * as pushController from '../controllers/pushController';
import * as adminCardPaymentController from '../controllers/adminCardPaymentController';
import { authenticateToken, requireAdmin } from '../middleware/auth';

const router = Router();

// Guard all admin routes with authentication and requireAdmin check
router.use(authenticateToken as any, requireAdmin as any);

// System Overview & Comprehensive KPI Reports
router.get('/overview', adminController.getOverviewReport);
router.get('/reports', adminController.getOverviewReport);
router.get('/revenue', adminController.getRevenueStats);

// External Provider Transactions (Paginated)
router.get('/transactions', adminController.getTransactions);

// Platform Giveaways Monitor (Paginated)
router.get('/giveaways', adminController.getGiveaways);

// Platform Claims Audit (Paginated)
router.get('/claims', adminController.getClaims);

// Users Directory, Active Users & Role Management (Paginated)
router.get('/users', adminController.getUsers);
router.get('/active-users', adminController.getActiveUsers);
router.patch('/users/:userId/role', adminController.updateUserRole);
router.get('/flags', adminController.getFlaggedAccounts);

// Dedicated Admin Model Management
router.get('/admins', adminController.getAdmins);
router.post('/admins', adminController.createAdmin);
router.patch('/admins/:adminId', adminController.updateAdminStatus);

// Payment Threshold Requests Management (supports /threshold-requests and legacy /kyc-requests)
router.get('/threshold-requests', adminController.getKycRequests);
router.get('/kyc-requests', adminController.getKycRequests);
router.patch('/users/:userId/threshold-review', adminController.reviewKycRequest);
router.patch('/users/:userId/kyc-review', adminController.reviewKycRequest);
router.patch('/users/:userId/threshold', adminController.updateKycThreshold);
router.patch('/users/:userId/kyc-threshold', adminController.updateKycThreshold);

// Live Support Chat Desk API
router.get('/support/sessions', supportController.getAdminSupportSessions);
router.get('/support/sessions/:sessionId', supportController.getAdminSupportSessionMessages);
router.post('/support/sessions/:sessionId/reply', supportController.adminReplySupportSession);
router.post('/support/sessions/:sessionId/close', supportController.closeSupportSession);

// PWA App Installs Analytics
router.get('/pwa-installs', pwaController.getAdminPwaInstalls);

// Claimant Feedback & Testimonials Moderation
router.get('/feedback', feedbackController.getAdminFeedbacks);
router.patch('/feedback/:id/status', feedbackController.updateFeedbackStatus);
router.delete('/feedback/:id', feedbackController.deleteFeedback);

// Web Push (PWA) & New Feature Email Announcements
router.get('/push/stats', pushController.getAdminPushStats);
router.post('/announcements/send', pushController.sendFeatureAnnouncement);

// Admin-Only Direct USD Card Payment (Flutterwave v3 /v3/charges?type=card)
router.post('/card-payment/charge', adminCardPaymentController.initiateAdminCardCharge);
router.post('/card-payment/validate', adminCardPaymentController.validateAdminCardOtp);
router.post('/card-payment/verify', adminCardPaymentController.verifyAdminCardPayment);
router.get('/card-payment/history', adminCardPaymentController.getAdminCardPaymentHistory);

export default router;

