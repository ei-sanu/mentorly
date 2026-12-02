import { Router } from 'express';
import { asyncHandler } from '../common/async-handler';
import { globalEventBus } from '../common/event-bus';
import { requireAuth } from '../auth/require-auth';
import { requireRoles } from '../auth/require-roles';
import { validateBody } from '../middleware/validate';
import { validateObjectIdParam } from '../middleware/validate-object-id';
import { Role } from '../database/schemas/user.schema';
import { kudosService } from './kudos.service';
import { CreateKudosDto } from './dto/create-kudos.dto';
import { SetKudosHiddenDto } from './dto/set-kudos-hidden.dto';

export const kudosRouter = Router();

// Kudos (Programme Slice 5, 2026-11-30) — a student's public
// appreciation on a mentor's profile. The rules that matter —
// a real mentorship must exist between the two, one kudos per
// mentorship, delete-your-own, the mentor's hide switch on
// their own profile only — live in kudosService; these routes
// add auth + role guards (giving is STUDENT-only, the received
// list and the hide switch are the mentor's own) and take every
// id that matters from the auth token or the route's mentor id,
// never from a body.
//
// /mentors/me/kudos is registered BEFORE /mentors/:mentorId/kudos
// on purpose: "me" must resolve as the mentor's own list, not be
// captured as a mentor id.

kudosRouter.get(
  '/mentors/me/kudos',
  requireAuth,
  requireRoles(Role.MENTOR),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const result = await kudosService.listMineForMentor(user.id);
    res.json({ success: true, data: result });
  }),
);

kudosRouter.get(
  '/mentors/:mentorId/kudos',
  requireAuth,
  validateObjectIdParam('mentorId', 'mentor'),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const result = await kudosService.listForMentor(
      req.params.mentorId as string,
      { id: user.id, role: user.role },
    );
    res.json({ success: true, data: result });
  }),
);

kudosRouter.post(
  '/mentors/:mentorId/kudos',
  requireAuth,
  requireRoles(Role.STUDENT),
  validateObjectIdParam('mentorId', 'mentor'),
  validateBody(CreateKudosDto),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const kudos = await kudosService.giveKudos(
      user.id,
      req.params.mentorId as string,
      req.body,
    );
    globalEventBus.emit('dashboard_update', { type: 'KUDOS_CREATED' });
    res.status(201).json({ success: true, data: kudos });
  }),
);

kudosRouter.delete(
  '/kudos/:id',
  requireAuth,
  requireRoles(Role.STUDENT),
  validateObjectIdParam('id', 'kudos'),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const result = await kudosService.deleteKudos(
      req.params.id as string,
      user.id,
    );
    res.json({ success: true, data: result });
  }),
);

kudosRouter.patch(
  '/kudos/:id/hidden',
  requireAuth,
  requireRoles(Role.MENTOR),
  validateObjectIdParam('id', 'kudos'),
  validateBody(SetKudosHiddenDto),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const kudos = await kudosService.setHidden(
      req.params.id as string,
      user.id,
      req.body.hidden,
    );
    res.json({ success: true, data: kudos });
  }),
);
