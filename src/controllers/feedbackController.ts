import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import Feedback from '../models/Feedback';
import Claim from '../models/Claim';
import Giveaway from '../models/Giveaway';
import PushService from '../services/pushService';
import { AuthRequest } from '../middleware/auth';

const submitFeedbackSchema = z.object({
  claimId: z.string().min(12),
  authorName: z.string().trim().min(2, 'Please enter your display name (at least 2 characters)').max(80),
  authorHandle: z.string().trim().max(60).optional().or(z.literal('')),
  rating: z.number().int().min(1).max(5),
  message: z
    .string()
    .trim()
    .min(10, 'Please share a bit more detail (at least 10 characters)')
    .max(500, 'Feedback must be 500 characters or fewer'),
});

const reviewFeedbackSchema = z.object({
  status: z.enum(['pending', 'approved', 'rejected']).optional(),
  featured: z.boolean().optional(),
});

/**
 * POST /api/feedback
 * Public endpoint for a claimant to submit post-claim feedback/testimony.
 * All submissions enter the 'pending' queue for admin review before appearing on the main website.
 */
export const submitClaimFeedback = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = submitFeedbackSchema.parse(req.body);

    const claim = await Claim.findById(data.claimId);
    if (!claim) {
      return res.status(404).json({ error: 'Claim record not found.' });
    }

    if (claim.status === 'failed' || claim.status === 'rejected_duplicate') {
      return res.status(400).json({ error: 'Feedback can only be submitted for valid claims.' });
    }

    const existing = await Feedback.findOne({ claim: claim._id });
    if (existing) {
      return res.status(409).json({
        error: 'You have already submitted feedback for this claim. Thank you!',
        feedback: existing,
      });
    }

    const giveaway = await Giveaway.findById(claim.giveaway).select('title');

    const feedback = await Feedback.create({
      claim: claim._id,
      giveaway: claim.giveaway,
      authorName: data.authorName,
      authorHandle: data.authorHandle?.trim() || '',
      rating: data.rating,
      message: data.message,
      amountReceived: claim.amount,
      currency: claim.currency,
      giveawayTitle: giveaway?.title || '',
      status: 'pending',
      featured: false,
    });

    // Notify admins via Web Push / PWA that a new winner testimony is awaiting review
    PushService.sendToAdmins({
      title: `New ${data.rating}★ Winner Feedback`,
      body: `${data.authorName}: "${data.message.slice(0, 100)}${data.message.length > 100 ? '...' : ''}"`,
      url: '/admin?tab=testimonials',
      tag: `feedback-${feedback._id}`,
    }).catch(() => {});

    return res.status(201).json({
      message: 'Thank you for your feedback! It will appear on Sprinkl once reviewed by our team.',
      feedback: {
        id: feedback._id,
        authorName: feedback.authorName,
        rating: feedback.rating,
        message: feedback.message,
        status: feedback.status,
        createdAt: feedback.createdAt,
      },
    });
  } catch (err: any) {
    if (err.name === 'ZodError') {
      return res.status(400).json({ error: err.errors[0].message });
    }
    if (err.code === 11000) {
      return res.status(409).json({ error: 'Feedback already submitted for this claim.' });
    }
    next(err);
  }
};

/**
 * GET /api/feedback/claim/:claimId
 * Checks whether feedback has already been submitted for a claim.
 */
export const getClaimFeedbackStatus = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const feedback = await Feedback.findOne({ claim: req.params.claimId }).select(
      'authorName authorHandle rating message status createdAt'
    );
    return res.json({
      submitted: Boolean(feedback),
      feedback: feedback || null,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/feedback/public
 * Returns admin-approved testimonials for display on the main landing page.
 */
export const getPublicTestimonials = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const limit = Math.min(Math.max(parseInt(String(req.query.limit || '12'), 10) || 12, 1), 30);

    const [testimonials, statsAgg] = await Promise.all([
      Feedback.find({ status: 'approved' })
        .sort({ featured: -1, reviewedAt: -1, createdAt: -1 })
        .limit(limit)
        .select('authorName authorHandle rating message amountReceived currency giveawayTitle featured reviewedAt createdAt')
        .lean(),
      Feedback.aggregate([
        { $match: { status: 'approved' } },
        {
          $group: {
            _id: null,
            totalApproved: { $sum: 1 },
            averageRating: { $avg: '$rating' },
          },
        },
      ]),
    ]);

    const stats = statsAgg[0] || { totalApproved: 0, averageRating: 5 };

    return res.json({
      testimonials,
      stats: {
        totalApproved: stats.totalApproved,
        averageRating: Number((stats.averageRating || 5).toFixed(1)),
      },
    });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/admin/feedback
 * Admin moderation queue for reviewing claimant testimonials.
 */
export const getAdminFeedbacks = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const status = String(req.query.status || 'all');
    const page = Math.max(parseInt(String(req.query.page || '1'), 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(String(req.query.limit || '20'), 10) || 20, 1), 100);
    const skip = (page - 1) * limit;

    const filter: any = {};
    if (status === 'pending' || status === 'approved' || status === 'rejected') {
      filter.status = status;
    }

    const [feedbacks, total, statusCounts, ratingAgg] = await Promise.all([
      Feedback.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate('giveaway', 'title slug currency')
        .lean(),
      Feedback.countDocuments(filter),
      Feedback.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      Feedback.aggregate([{ $group: { _id: null, avg: { $avg: '$rating' } } }]),
    ]);

    const counts: Record<string, number> = { pending: 0, approved: 0, rejected: 0 };
    for (const row of statusCounts) {
      if (row._id && counts[row._id] !== undefined) {
        counts[row._id] = row.count;
      }
    }

    return res.json({
      feedbacks,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
      stats: {
        pendingCount: counts.pending,
        approvedCount: counts.approved,
        rejectedCount: counts.rejected,
        totalCount: counts.pending + counts.approved + counts.rejected,
        averageRating: Number((ratingAgg[0]?.avg || 0).toFixed(1)),
      },
    });
  } catch (err) {
    next(err);
  }
};

/**
 * PATCH /api/admin/feedback/:id/status
 * Approve, reject, or feature/unfeature a testimonial.
 */
export const updateFeedbackStatus = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const data = reviewFeedbackSchema.parse(req.body);

    const update: any = {};
    if (data.status !== undefined) {
      update.status = data.status;
      update.reviewedBy = req.admin?._id || req.user?._id;
      update.reviewedAt = new Date();
      if (data.status !== 'approved') {
        update.featured = false;
      }
    }
    if (data.featured !== undefined) {
      update.featured = data.featured;
    }

    const feedback = await Feedback.findByIdAndUpdate(req.params.id, update, { new: true });
    if (!feedback) {
      return res.status(404).json({ error: 'Feedback record not found.' });
    }

    return res.json({
      message:
        data.status === 'approved'
          ? 'Testimonial approved and published to the main website!'
          : data.status === 'rejected'
          ? 'Feedback rejected.'
          : 'Feedback updated.',
      feedback,
    });
  } catch (err: any) {
    if (err.name === 'ZodError') {
      return res.status(400).json({ error: err.errors[0].message });
    }
    next(err);
  }
};

/**
 * DELETE /api/admin/feedback/:id
 */
export const deleteFeedback = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const deleted = await Feedback.findByIdAndDelete(req.params.id);
    if (!deleted) {
      return res.status(404).json({ error: 'Feedback record not found.' });
    }
    return res.json({ message: 'Feedback deleted permanently.' });
  } catch (err) {
    next(err);
  }
};
