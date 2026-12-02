import { Router } from 'express';
import { asyncHandler } from '../common/async-handler';
import { requireAuth } from '../auth/require-auth';
import { validateBody } from '../middleware/validate';
import { validateObjectIdParam } from '../middleware/validate-object-id';
import { sessionAiService } from './session-ai.service';
import { SaveWrapUpDto } from './dto/save-wrapup.dto';
import { ConfirmWrapUpDto } from './dto/confirm-wrapup.dto';
import { UpsertScorecardDto } from './dto/upsert-scorecard.dto';

export const sessionAiRouter = Router();

// Session AI (Programme Slice 7, 2026-11-30) — Mentorly AI
// session briefs, post-session wrap-ups, and mock-interview
// scorecards, all hanging off the session they belong to.
//
// Guards: requireAuth everywhere (which also holds the
// role-pending fence — a PENDING user never reaches this module).
// Everything finer is enforced in sessionAiService, the platform
// pattern: the caller must participate in the session's
// mentorship (403 otherwise), only the mentor scores, and only
// the student confirms a wrap-up's proposals as goals. Every id
// that matters comes from the path + the auth token, never from
// a body.
//
// Generation is ON DEMAND only (the two POST .../generate and
// .../organise routes) — there are no background jobs. When the
// AI engine is unavailable the service throws an honest error
// and stores nothing.

sessionAiRouter.get(
  '/sessions/:id/brief',
  requireAuth,
  validateObjectIdParam('id', 'session'),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const brief = await sessionAiService.getBrief(req.params.id as string, user.id);
    res.json({ success: true, data: brief });
  }),
);

sessionAiRouter.post(
  '/sessions/:id/brief/generate',
  requireAuth,
  validateObjectIdParam('id', 'session'),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const brief = await sessionAiService.generateBrief(req.params.id as string, user.id);
    res.json({ success: true, data: brief });
  }),
);

sessionAiRouter.get(
  '/sessions/:id/wrapup',
  requireAuth,
  validateObjectIdParam('id', 'session'),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const wrapUp = await sessionAiService.getWrapUp(req.params.id as string, user.id);
    res.json({ success: true, data: wrapUp });
  }),
);

sessionAiRouter.put(
  '/sessions/:id/wrapup',
  requireAuth,
  validateObjectIdParam('id', 'session'),
  validateBody(SaveWrapUpDto),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const wrapUp = await sessionAiService.saveWrapUp(req.params.id as string, user.id, req.body);
    res.json({ success: true, data: wrapUp });
  }),
);

sessionAiRouter.post(
  '/sessions/:id/wrapup/organise',
  requireAuth,
  validateObjectIdParam('id', 'session'),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const wrapUp = await sessionAiService.organiseWrapUp(req.params.id as string, user.id);
    res.json({ success: true, data: wrapUp });
  }),
);

sessionAiRouter.post(
  '/sessions/:id/wrapup/confirm',
  requireAuth,
  validateObjectIdParam('id', 'session'),
  validateBody(ConfirmWrapUpDto),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const wrapUp = await sessionAiService.confirmWrapUp(
      req.params.id as string,
      user.id,
      req.body.targetDate,
    );
    res.json({ success: true, data: wrapUp });
  }),
);

sessionAiRouter.get(
  '/sessions/:id/scorecard',
  requireAuth,
  validateObjectIdParam('id', 'session'),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const scorecard = await sessionAiService.getScorecard(req.params.id as string, user.id);
    res.json({ success: true, data: scorecard });
  }),
);

sessionAiRouter.put(
  '/sessions/:id/scorecard',
  requireAuth,
  validateObjectIdParam('id', 'session'),
  validateBody(UpsertScorecardDto),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const scorecard = await sessionAiService.upsertScorecard(req.params.id as string, user.id, req.body);
    res.json({ success: true, data: scorecard });
  }),
);

// The signed-in student's own scorecards over time, with
// per-category averages computed from the real rows (service).
sessionAiRouter.get(
  '/scorecards/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const trend = await sessionAiService.listScorecardsForStudent(user.id);
    res.json({ success: true, data: trend });
  }),
);
