import { Router } from 'express';
import { asyncHandler } from '../common/async-handler';
import { validateObjectIdParam } from '../middleware/validate-object-id';
import { publicProfilesService } from './profiles.service';

export const publicProfilesRouter = Router();

// Public mentor profiles (Programme Slice 5, 2026-11-30) — the
// read behind the shareable /mentors/:id page. This route is
// PUBLIC by design: it carries no requireAuth, because the page
// it serves is a no-login page. That is safe only because the
// service behind it returns a strict whitelist (see
// profiles.service.ts): the mentor's public-facing profile
// fields, aggregates computed from real records, and their
// visible kudos — and nothing at all beyond { id, isPublic:
// false } when the mentor's profileVisibility switch is off.
// No email, phone, Clerk id, or account data is ever read by
// this path.

publicProfilesRouter.get(
  '/public/mentors/:id',
  validateObjectIdParam('id', 'mentor'),
  asyncHandler(async (req, res) => {
    const profile = await publicProfilesService.getPublicMentorProfile(
      req.params.id as string,
    );
    res.json({ success: true, data: profile });
  }),
);
