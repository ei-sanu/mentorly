import { Router } from 'express';
import { asyncHandler } from '../common/async-handler';
import { globalEventBus } from '../common/event-bus';
import { requireAuth } from '../auth/require-auth';
import { requireRoles } from '../auth/require-roles';
import { validateBody } from '../middleware/validate';
import { validateObjectIdParam } from '../middleware/validate-object-id';
import { Role } from '../database/schemas/user.schema';
import { placementApplicationsService } from './placement-applications.service';
import { CreateApplicationDto } from './dto/create-application.dto';

export const placementStudentRouter = Router();

// Student-side placement routes (Programme Slice 1, 2026-11-30) — the
// create step the placement loop was missing. The officer surface
// (placement-officer.routes.ts) posts opportunities and lists/updates
// applications; these routes let a STUDENT read the ACTIVE
// opportunities, apply to one, and read their own applications back.
//
// Guards mirror the officer router exactly: requireAuth first (which
// also holds the role-pending fence — a PENDING user never gets
// here), then requireRoles(Role.STUDENT), so only a student can call
// any of these. The student id always comes from the auth token,
// never from the body; the service enforces the rest (opportunity
// exists + ACTIVE, one application per student per opportunity,
// officer notified).

placementStudentRouter.get(
  '/students/me/opportunities',
  requireAuth,
  requireRoles(Role.STUDENT),
  asyncHandler(async (req, res) => {
    const opportunities = await placementApplicationsService.listActiveOpportunities();
    res.json({ success: true, data: opportunities });
  }),
);

placementStudentRouter.get(
  '/students/me/applications',
  requireAuth,
  requireRoles(Role.STUDENT),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const applications = await placementApplicationsService.listMyApplications(user.id);
    res.json({ success: true, data: applications });
  }),
);

placementStudentRouter.post(
  '/students/me/opportunities/:opportunityId/apply',
  requireAuth,
  requireRoles(Role.STUDENT),
  validateObjectIdParam('opportunityId', 'opportunity'),
  validateBody(CreateApplicationDto),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const application = await placementApplicationsService.apply(
      user.id,
      req.params.opportunityId as string,
      req.body,
    );
    globalEventBus.emit('dashboard_update', { type: 'APPLICATION_CREATED' });
    res.status(201).json({ success: true, data: application });
  }),
);
