import { Router } from 'express';
import { asyncHandler } from '../common/async-handler';
import { globalEventBus } from '../common/event-bus';
import { requireAuth } from '../auth/require-auth';
import { requireRoles } from '../auth/require-roles';
import { validateBody } from '../middleware/validate';
import { validateObjectIdParam } from '../middleware/validate-object-id';
import { Role } from '../database/schemas/user.schema';
import { programmesService } from './programmes.service';
import { CreateProgrammeDto } from './dto/create-programme.dto';
import { UpdateProgrammeDto } from './dto/update-programme.dto';
import { CreateMilestoneDto } from './dto/create-milestone.dto';

export const programmesRouter = Router();

// Programmes (Programme Slice 4, 2026-11-30) — themed cohorts run
// by the placement cell (PLACEMENT_OFFICER) or an ADMIN, with a
// start, shared milestones, and an end. Students join as
// participants, mentors join as programme mentors; mentorship
// inside a programme runs through the existing requests flow, so
// there is deliberately no programme-scoped request or matching
// route here.
//
// Guards: requireAuth everywhere (which also holds the
// role-pending fence — a PENDING user never gets here).
// Create/manage routes add requireRoles(PLACEMENT_OFFICER, ADMIN);
// join/leave add requireRoles(STUDENT, MENTOR). The finer rules —
// organiser-only edits and milestones, the duplicate-join guard,
// enrolment closing with the programme — live in
// programmesService, and every id that matters (organiser,
// member) comes from the auth token, never from a body.

programmesRouter.get(
  '/programmes',
  requireAuth,
  asyncHandler(async (req, res) => {
    const programmes = await programmesService.listProgrammes();
    res.json({ success: true, data: programmes });
  }),
);

programmesRouter.get(
  '/programmes/me',
  requireAuth,
  requireRoles(Role.STUDENT, Role.MENTOR),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const programmes = await programmesService.listMyProgrammes(user.id);
    res.json({ success: true, data: programmes });
  }),
);

programmesRouter.get(
  '/programmes/organised',
  requireAuth,
  requireRoles(Role.PLACEMENT_OFFICER, Role.ADMIN),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const programmes = await programmesService.listOrganisedProgrammes(user.id, user.role);
    res.json({ success: true, data: programmes });
  }),
);

programmesRouter.post(
  '/programmes',
  requireAuth,
  requireRoles(Role.PLACEMENT_OFFICER, Role.ADMIN),
  validateBody(CreateProgrammeDto),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const programme = await programmesService.createProgramme(user.id, req.body);
    globalEventBus.emit('dashboard_update', { type: 'PROGRAMME_CREATED' });
    res.status(201).json({ success: true, data: programme });
  }),
);

programmesRouter.get(
  '/programmes/:id',
  requireAuth,
  validateObjectIdParam('id', 'programme'),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const programme = await programmesService.getProgramme(req.params.id as string, {
      id: user.id,
      role: user.role,
    });
    res.json({ success: true, data: programme });
  }),
);

programmesRouter.patch(
  '/programmes/:id',
  requireAuth,
  requireRoles(Role.PLACEMENT_OFFICER, Role.ADMIN),
  validateObjectIdParam('id', 'programme'),
  validateBody(UpdateProgrammeDto),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const programme = await programmesService.updateProgramme(
      user.id,
      user.role,
      req.params.id as string,
      req.body,
    );
    res.json({ success: true, data: programme });
  }),
);

programmesRouter.post(
  '/programmes/:id/join',
  requireAuth,
  requireRoles(Role.STUDENT, Role.MENTOR),
  validateObjectIdParam('id', 'programme'),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const programme = await programmesService.joinProgramme(
      user.id,
      user.role,
      req.params.id as string,
    );
    globalEventBus.emit('dashboard_update', { type: 'PROGRAMME_JOINED' });
    res.status(201).json({ success: true, data: programme });
  }),
);

programmesRouter.post(
  '/programmes/:id/leave',
  requireAuth,
  requireRoles(Role.STUDENT, Role.MENTOR),
  validateObjectIdParam('id', 'programme'),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const result = await programmesService.leaveProgramme(
      user.id,
      req.params.id as string,
    );
    globalEventBus.emit('dashboard_update', { type: 'PROGRAMME_LEFT' });
    res.json(result);
  }),
);

programmesRouter.post(
  '/programmes/:id/milestones',
  requireAuth,
  requireRoles(Role.PLACEMENT_OFFICER, Role.ADMIN),
  validateObjectIdParam('id', 'programme'),
  validateBody(CreateMilestoneDto),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const programme = await programmesService.addMilestone(
      user.id,
      user.role,
      req.params.id as string,
      req.body,
    );
    res.status(201).json({ success: true, data: programme });
  }),
);

programmesRouter.delete(
  '/programmes/:id/milestones/:milestoneId',
  requireAuth,
  requireRoles(Role.PLACEMENT_OFFICER, Role.ADMIN),
  validateObjectIdParam('id', 'programme'),
  validateObjectIdParam('milestoneId', 'milestone'),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const programme = await programmesService.removeMilestone(
      user.id,
      user.role,
      req.params.id as string,
      req.params.milestoneId as string,
    );
    res.json({ success: true, data: programme });
  }),
);
