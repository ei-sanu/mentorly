import { Router } from 'express';
import { asyncHandler } from '../common/async-handler';
import { globalEventBus } from '../common/event-bus';
import { requireAuth } from '../auth/require-auth';
import { requireRoles } from '../auth/require-roles';
import { validateBody } from '../middleware/validate';
import { validateObjectIdParam } from '../middleware/validate-object-id';
import { Role } from '../database/schemas/user.schema';
import { talksService } from './talks.service';
import { talkRoomService } from './talk-room.service';
import { CreateTalkDto } from './dto/create-talk.dto';
import { CancelTalkDto } from './dto/cancel-talk.dto';

export const talksRouter = Router();

// Talks (Programme Slice 5, 2026-11-30) — group sessions /
// alumni talks: one-to-many hosted sessions, separate from the
// 1:1 mentorship sessions. A talk is hosted by a MENTOR, a
// PLACEMENT_OFFICER, or an ADMIN; students RSVP (student-only —
// mentors host or speak, they do not RSVP as attendees; hosting
// is the mentor's way into a talk).
//
// Guards: requireAuth everywhere (which also holds the
// role-pending fence — a PENDING user never gets here). Create
// and host routes add requireRoles(MENTOR, PLACEMENT_OFFICER,
// ADMIN); RSVP routes add requireRoles(STUDENT). The finer
// rules — capacity, the waitlist and its promotion order, the
// duplicate guard, RSVPs closing at start time, host-only
// cancel, name-list scoping — live in talksService, and every id
// that matters (host, student) comes from the auth token, never
// from a body.

talksRouter.get(
  '/talks',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const talks = await talksService.listUpcoming({ id: user.id, role: user.role });
    res.json({ success: true, data: talks });
  }),
);

talksRouter.get(
  '/talks/me',
  requireAuth,
  requireRoles(Role.STUDENT),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const talks = await talksService.listMyTalks(user.id);
    res.json({ success: true, data: talks });
  }),
);

talksRouter.get(
  '/talks/hosted',
  requireAuth,
  requireRoles(Role.MENTOR, Role.PLACEMENT_OFFICER, Role.ADMIN),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const talks = await talksService.listHostedTalks(user.id, user.role);
    res.json({ success: true, data: talks });
  }),
);

talksRouter.post(
  '/talks',
  requireAuth,
  requireRoles(Role.MENTOR, Role.PLACEMENT_OFFICER, Role.ADMIN),
  validateBody(CreateTalkDto),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const talk = await talksService.createTalk(user.id, req.body);
    globalEventBus.emit('dashboard_update', { type: 'TALK_CREATED' });
    res.status(201).json({ success: true, data: talk });
  }),
);

talksRouter.get(
  '/talks/:id',
  requireAuth,
  validateObjectIdParam('id', 'talk'),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const talk = await talksService.getTalk(req.params.id as string, {
      id: user.id,
      role: user.role,
    });
    res.json({ success: true, data: talk });
  }),
);

talksRouter.post(
  '/talks/:id/rsvp',
  requireAuth,
  requireRoles(Role.STUDENT),
  validateObjectIdParam('id', 'talk'),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const talk = await talksService.rsvp(req.params.id as string, user.id);
    globalEventBus.emit('dashboard_update', { type: 'TALK_RSVP' });
    res.status(201).json({ success: true, data: talk });
  }),
);

talksRouter.post(
  '/talks/:id/cancel-rsvp',
  requireAuth,
  requireRoles(Role.STUDENT),
  validateObjectIdParam('id', 'talk'),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const talk = await talksService.cancelRsvp(req.params.id as string, user.id);
    globalEventBus.emit('dashboard_update', { type: 'TALK_RSVP_CANCELLED' });
    res.json({ success: true, data: talk });
  }),
);

talksRouter.post(
  '/talks/:id/cancel',
  requireAuth,
  requireRoles(Role.MENTOR, Role.PLACEMENT_OFFICER, Role.ADMIN),
  validateObjectIdParam('id', 'talk'),
  validateBody(CancelTalkDto),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const talk = await talksService.cancelTalk(
      req.params.id as string,
      user.id,
      user.role,
      req.body,
    );
    globalEventBus.emit('dashboard_update', { type: 'TALK_CANCELLED' });
    res.json({ success: true, data: talk });
  }),
);

// ─── Live room (2026-12-01) ──────────────────────────────────────
// The room lifecycle + reads over REST; the live transport itself
// is the /talks socket gateway (sockets/talks.socket.ts). Rules —
// host-or-admin lifecycle, the open window, the join/history/
// attendance access gate (host, admin, confirmed attendee) — live
// in talkRoomService. Start/end/regenerate carry the host role
// guard for parity with cancel; the service's host-or-ADMIN check
// is the real enforcement (an ADMIN who is not the host may run
// the room; a mentor who is not the host may not).

talksRouter.post(
  '/talks/:id/room/start',
  requireAuth,
  requireRoles(Role.MENTOR, Role.PLACEMENT_OFFICER, Role.ADMIN),
  validateObjectIdParam('id', 'talk'),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const talk = await talkRoomService.startRoom(req.params.id as string, {
      id: user.id,
      role: user.role,
    });
    globalEventBus.emit('dashboard_update', { type: 'TALK_ROOM_STARTED' });
    res.json({ success: true, data: talk });
  }),
);

talksRouter.post(
  '/talks/:id/room/end',
  requireAuth,
  requireRoles(Role.MENTOR, Role.PLACEMENT_OFFICER, Role.ADMIN),
  validateObjectIdParam('id', 'talk'),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const talk = await talkRoomService.endRoom(req.params.id as string, {
      id: user.id,
      role: user.role,
    });
    globalEventBus.emit('dashboard_update', { type: 'TALK_ROOM_ENDED' });
    // The /talks gateway listens for this to close the live room
    // (state event + presence clear) for everyone still inside.
    globalEventBus.emit('talk_room_ended', { talkId: req.params.id as string });
    res.json({ success: true, data: talk });
  }),
);

talksRouter.post(
  '/talks/:id/room/regenerate-summary',
  requireAuth,
  requireRoles(Role.MENTOR, Role.PLACEMENT_OFFICER, Role.ADMIN),
  validateObjectIdParam('id', 'talk'),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const talk = await talkRoomService.regenerateSummary(req.params.id as string, {
      id: user.id,
      role: user.role,
    });
    res.json({ success: true, data: talk });
  }),
);

talksRouter.get(
  '/talks/:id/messages',
  requireAuth,
  validateObjectIdParam('id', 'talk'),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const messages = await talkRoomService.listMessages(req.params.id as string, {
      id: user.id,
      role: user.role,
    });
    res.json({ success: true, data: messages });
  }),
);

talksRouter.get(
  '/talks/:id/attendance',
  requireAuth,
  validateObjectIdParam('id', 'talk'),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const attendance = await talkRoomService.listAttendance(req.params.id as string, {
      id: user.id,
      role: user.role,
    });
    res.json({ success: true, data: attendance });
  }),
);
