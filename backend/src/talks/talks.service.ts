import { Types } from 'mongoose';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '../common/errors';
import {
  TalkModel,
  TalkRsvpModel,
  UserModel,
} from '../database/models';
import {
  TalkStatus,
  TalkRoomStatus,
  TalkSummaryStatus,
} from '../database/schemas/talk.schema';
import { TalkRsvpStatus } from '../database/schemas/talk-rsvp.schema';
import { Role } from '../database/schemas/user.schema';
import { notificationsService } from '../notifications/notifications.service';
import { CreateTalkDto } from './dto/create-talk.dto';
import { CancelTalkDto } from './dto/cancel-talk.dto';

/**
 * Talks (Programme Slice 5, 2026-11-30) — group sessions /
 * alumni talks: one-to-many hosted sessions, deliberately a
 * separate module from the 1:1 mentorship sessions (a talk has a
 * host, a seat capacity and an RSVP list; a session has a
 * mentorship and two participants — bending the session schema
 * to fit both would have broken its participant rules).
 *
 * Rules, enforced here (the routes add auth + role guards):
 *  - the host is ALWAYS the authenticated requester — a method
 *    argument, never a request body field. Hosts are MENTOR,
 *    PLACEMENT_OFFICER, or ADMIN (the route guard admits exactly
 *    those three);
 *  - the meeting link is a real link the host pastes, validated
 *    http/https exactly like session links (the sessions
 *    service's rule). Nothing in this module — or anywhere in
 *    Mentorly — generates a meeting link;
 *  - endsAt must be after startsAt, checked on create;
 *  - RSVP is student-only (route guard) and closes once the talk
 *    has started; a cancelled talk takes no RSVPs;
 *  - seats are finite: CONFIRMED RSVPs up to capacity, then a
 *    WAITLIST in createdAt order. One active RSVP per student
 *    per talk — a duplicate is a 409 with the honest message
 *    (the schema has no unique index, so the guard lives here,
 *    as in programmes / placement);
 *  - cancelling a CONFIRMED RSVP promotes the first waitlisted
 *    student, who is notified; cancelling the talk notifies
 *    every active attendee. All notifications go through
 *    notificationsService and are best-effort — a notification
 *    failure never fails the RSVP, the promotion, or the cancel
 *    that caused it;
 *  - attendee and waitlist NAMES are returned only to the talk's
 *    host or an ADMIN (in the service, not the UI); everyone else
 *    gets counts. The meeting link is returned only to the host,
 *    an admin, or a CONFIRMED attendee — the people who can
 *    actually join.
 *  - the LIVE ROOM (2026-12-01) is owned by talk-room.service.ts;
 *    mapTalk only surfaces its state (roomStatus / summaryStatus
 *    for every viewer; the generated summary text under the same
 *    host/admin/confirmed rule as the meeting link).
 */

function fullName(user: any): string {
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
  return name || 'A member';
}

/** The sessions service's link rule, verbatim in spirit: http/https only. */
function isValidHttpUrl(value: any): boolean {
  if (typeof value !== 'string' || value.trim() === '') return false;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

export class TalksService {
  private readonly talkModel = TalkModel;
  private readonly rsvpModel = TalkRsvpModel;
  private readonly userModel = UserModel;

  private async findTalkOr404(talkId: string): Promise<any> {
    const talk = await this.talkModel
      .findById(new Types.ObjectId(talkId))
      .lean();
    if (!talk) {
      throw new NotFoundException(
        "We couldn't find that talk. It may have been removed.",
      );
    }
    return talk;
  }

  /** Active (CONFIRMED + WAITLISTED) RSVP rows for a talk, in queue order. */
  private async activeRsvps(talkId: any): Promise<any[]> {
    const rows = await this.rsvpModel
      .find({
        talkId,
        status: { $in: [TalkRsvpStatus.CONFIRMED, TalkRsvpStatus.WAITLISTED] },
      })
      .sort({ createdAt: 1 })
      .lean();
    return rows as any[];
  }

  private async namesFor(userIds: string[]): Promise<Map<string, string>> {
    if (userIds.length === 0) return new Map();
    const users = await this.userModel
      .find({ _id: { $in: userIds.map((id) => new Types.ObjectId(id)) } })
      .lean();
    return new Map((users as any[]).map((u) => [u._id.toString(), fullName(u)]));
  }

  /**
   * The talk payload every read returns. `meetingUrl` is present
   * only for the host, an admin, or a CONFIRMED attendee.
   * Attendee/waitlist name lists are present only for the host or
   * an admin; `viewerRsvp` describes the viewer's own RSVP
   * (status + waitlist position) when they have an active one.
   */
  private async mapTalk(
    talk: any,
    viewer?: { id: string; role: string },
  ): Promise<any> {
    const rsvps = await this.activeRsvps(talk._id);
    const confirmed = rsvps.filter((r) => r.status === TalkRsvpStatus.CONFIRMED);
    const waitlisted = rsvps.filter((r) => r.status === TalkRsvpStatus.WAITLISTED);

    const host = await this.userModel.findById(talk.hostId).lean();
    const isHost = !!viewer && talk.hostId.toString() === viewer.id;
    const isAdmin = !!viewer && viewer.role === Role.ADMIN;
    const seesNames = isHost || isAdmin;

    let viewerRsvp: any = null;
    if (viewer) {
      const mine = rsvps.find((r) => r.studentId.toString() === viewer.id);
      if (mine) {
        viewerRsvp = {
          status: mine.status,
          ...(mine.status === TalkRsvpStatus.WAITLISTED
            ? {
                waitlistPosition:
                  waitlisted.findIndex(
                    (r) => r._id.toString() === mine._id.toString(),
                  ) + 1,
              }
            : {}),
        };
      }
    }

    const payload: any = {
      id: talk._id.toString(),
      title: talk.title,
      description: talk.description || '',
      startsAt: talk.startsAt,
      endsAt: talk.endsAt,
      capacity: talk.capacity,
      status: talk.status,
      ...(talk.cancelReason ? { cancelReason: talk.cancelReason } : {}),
      host: { userId: talk.hostId.toString(), name: fullName(host) },
      confirmedCount: confirmed.length,
      waitlistCount: waitlisted.length,
      seatsLeft: Math.max(0, talk.capacity - confirmed.length),
      viewerRsvp,
      ...(isHost || isAdmin || viewerRsvp?.status === TalkRsvpStatus.CONFIRMED
        ? { meetingUrl: talk.meetingUrl }
        : {}),
      // Live room (2026-12-01): lifecycle + summary state are
      // public to anyone who can view the talk (they explain the
      // room card the page renders); the summary TEXT follows the
      // meeting-link rule — host, admin, or confirmed attendee.
      roomStatus: talk.roomStatus || TalkRoomStatus.NOT_OPEN,
      ...(talk.roomStartedAt ? { roomStartedAt: talk.roomStartedAt } : {}),
      ...(talk.roomEndedAt ? { roomEndedAt: talk.roomEndedAt } : {}),
      summaryStatus: talk.summaryStatus || TalkSummaryStatus.NONE,
      ...((isHost || isAdmin || viewerRsvp?.status === TalkRsvpStatus.CONFIRMED) &&
      talk.summaryStatus === TalkSummaryStatus.GENERATED
        ? {
            aiSummary: talk.aiSummary || '',
            aiActionItems: Array.isArray(talk.aiActionItems) ? talk.aiActionItems : [],
            ...(talk.summaryGeneratedAt
              ? { summaryGeneratedAt: talk.summaryGeneratedAt }
              : {}),
          }
        : {}),
    };

    if (seesNames) {
      const names = await this.namesFor(
        rsvps.map((r) => r.studentId.toString()),
      );
      payload.attendees = confirmed.map((r) => ({
        userId: r.studentId.toString(),
        name: names.get(r.studentId.toString()) || 'A student',
      }));
      payload.waitlist = waitlisted.map((r, i) => ({
        userId: r.studentId.toString(),
        name: names.get(r.studentId.toString()) || 'A student',
        position: i + 1,
      }));
    }

    return payload;
  }

  /** Host a talk as the authenticated requester. */
  async createTalk(hostUserId: string, dto: CreateTalkDto): Promise<any> {
    const startsAt = new Date(dto.startsAt);
    const endsAt = new Date(dto.endsAt);
    if (isNaN(startsAt.getTime()) || isNaN(endsAt.getTime())) {
      throw new BadRequestException('The talk dates must be valid dates.');
    }
    if (endsAt.getTime() <= startsAt.getTime()) {
      throw new BadRequestException('The end time must be after the start time.');
    }
    if (!isValidHttpUrl(dto.meetingUrl)) {
      throw new BadRequestException('Meeting link must be a valid http(s) URL');
    }
    const talk = new this.talkModel({
      hostId: new Types.ObjectId(hostUserId),
      title: (dto.title || '').trim(),
      description: (dto.description || '').trim(),
      startsAt,
      endsAt,
      capacity: dto.capacity,
      meetingUrl: (dto.meetingUrl || '').trim(),
      status: TalkStatus.SCHEDULED,
    });
    await talk.save();
    return this.mapTalk(talk.toObject(), { id: hostUserId, role: '' });
  }

  /**
   * Upcoming talks for browsing: SCHEDULED and not yet ended,
   * soonest first. (A talk that has started but not ended is
   * still listed — it is happening — but its RSVPs are closed;
   * the detail says so through the same startsAt the UI shows.)
   */
  async listUpcoming(viewer?: { id: string; role: string }): Promise<any[]> {
    const rows = await this.talkModel
      .find({ status: TalkStatus.SCHEDULED, endsAt: { $gte: new Date() } })
      .sort({ startsAt: 1 })
      .lean();
    const out: any[] = [];
    for (const row of rows as any[]) {
      const mapped = await this.mapTalk(row, viewer);
      // The browse list never carries the meeting link — it is
      // for attendees, on the detail.
      delete mapped.meetingUrl;
      out.push(mapped);
    }
    return out;
  }

  /** One talk in full, scoped to the viewer (see mapTalk). */
  async getTalk(
    talkId: string,
    viewer?: { id: string; role: string },
  ): Promise<any> {
    const talk = await this.findTalkOr404(talkId);
    return this.mapTalk(talk, viewer);
  }

  /** The talks the requester hosts, newest first, all statuses. */
  async listHostedTalks(hostUserId: string, role: string): Promise<any[]> {
    const rows = await this.talkModel
      .find({ hostId: new Types.ObjectId(hostUserId) })
      .sort({ startsAt: -1 })
      .lean();
    const out: any[] = [];
    for (const row of rows as any[]) {
      out.push(await this.mapTalk(row, { id: hostUserId, role }));
    }
    return out;
  }

  /**
   * The talks a student has an active RSVP for, soonest first —
   * each row is the talk payload (whose viewerRsvp carries the
   * student's own status and waitlist position).
   */
  async listMyTalks(studentUserId: string): Promise<any[]> {
    const rsvps = await this.rsvpModel
      .find({
        studentId: new Types.ObjectId(studentUserId),
        status: { $in: [TalkRsvpStatus.CONFIRMED, TalkRsvpStatus.WAITLISTED] },
      })
      .sort({ createdAt: 1 })
      .lean();
    if ((rsvps as any[]).length === 0) return [];
    const talkIds = (rsvps as any[]).map((r) => r.talkId.toString());
    const talks = await this.talkModel
      .find({ _id: { $in: talkIds.map((id) => new Types.ObjectId(id)) } })
      .lean();
    const byId = new Map((talks as any[]).map((t) => [t._id.toString(), t]));
    const viewer = { id: studentUserId, role: Role.STUDENT };
    const out: any[] = [];
    for (const talk of (talks as any[]).slice().sort(
      (a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime(),
    )) {
      if (!byId.has(talk._id.toString())) continue;
      out.push(await this.mapTalk(talk, viewer));
    }
    return out;
  }

  /**
   * RSVP to a talk as the authenticated student. Seats fill in
   * order: CONFIRMED up to capacity, then WAITLISTED. The student
   * gets their confirmation (or waitlist) notice and the host
   * gets the new-RSVP notice — both best-effort.
   */
  async rsvp(talkId: string, studentUserId: string): Promise<any> {
    const talk = await this.findTalkOr404(talkId);
    if (talk.status === TalkStatus.CANCELLED) {
      throw new BadRequestException(
        `The ${talk.title} talk has been cancelled, so it isn't taking RSVPs.`,
      );
    }
    if (new Date(talk.startsAt).getTime() <= Date.now()) {
      throw new BadRequestException(
        `The ${talk.title} talk has already started, so RSVPs are closed.`,
      );
    }
    const studentObjectId = new Types.ObjectId(studentUserId);
    const existing = await this.rsvpModel
      .findOne({
        talkId: talk._id,
        studentId: studentObjectId,
        status: { $in: [TalkRsvpStatus.CONFIRMED, TalkRsvpStatus.WAITLISTED] },
      })
      .lean();
    if (existing) {
      throw new ConflictException(
        `You have already RSVP'd to the ${talk.title} talk.`,
      );
    }

    const rsvps = await this.activeRsvps(talk._id);
    const confirmedCount = rsvps.filter(
      (r) => r.status === TalkRsvpStatus.CONFIRMED,
    ).length;
    const status =
      confirmedCount < talk.capacity
        ? TalkRsvpStatus.CONFIRMED
        : TalkRsvpStatus.WAITLISTED;
    const rsvp = new this.rsvpModel({
      talkId: talk._id,
      studentId: studentObjectId,
      status,
    });
    await rsvp.save();

    // Notifications — best-effort by design (see the class
    // comment): the RSVP stands even if a notice fails.
    try {
      const student = await this.userModel.findById(studentObjectId).lean();
      const studentName = fullName(student);
      if (status === TalkRsvpStatus.CONFIRMED) {
        await notificationsService.create(
          studentUserId,
          'TALK_RSVP_CONFIRMED',
          'Your seat is reserved',
          `You're confirmed for the ${talk.title} talk.`,
          { talkId: talk._id.toString() },
          { entityType: 'talk', entityId: talk._id.toString() },
        );
      } else {
        await notificationsService.create(
          studentUserId,
          'TALK_WAITLISTED',
          'You are on the waitlist',
          `The ${talk.title} talk is full, so you're on the waitlist. We'll let you know if a seat opens up.`,
          { talkId: talk._id.toString() },
          { entityType: 'talk', entityId: talk._id.toString() },
        );
      }
      await notificationsService.create(
        talk.hostId.toString(),
        'TALK_RSVP_RECEIVED',
        'New RSVP for your talk',
        `${studentName} RSVP'd to your talk ${talk.title}.`,
        { talkId: talk._id.toString() },
        {
          actorName: studentName,
          entityType: 'talk',
          entityId: talk._id.toString(),
        },
      );
    } catch {
      // The RSVP is saved; a missed notification must not turn a
      // successful RSVP into an error the student retries (the
      // retry would land on the duplicate guard anyway).
    }

    return this.mapTalk(talk, { id: studentUserId, role: Role.STUDENT });
  }

  /**
   * Cancel the caller's own RSVP. If a seat frees up and the
   * talk is still upcoming, the first waitlisted student is
   * promoted to CONFIRMED and notified.
   */
  async cancelRsvp(talkId: string, studentUserId: string): Promise<any> {
    const talk = await this.findTalkOr404(talkId);
    const studentObjectId = new Types.ObjectId(studentUserId);
    const mine = await this.rsvpModel
      .findOne({
        talkId: talk._id,
        studentId: studentObjectId,
        status: { $in: [TalkRsvpStatus.CONFIRMED, TalkRsvpStatus.WAITLISTED] },
      })
      .lean();
    if (!mine) {
      throw new NotFoundException(
        `You don't have an RSVP for the ${talk.title} talk.`,
      );
    }
    await this.rsvpModel.findByIdAndUpdate((mine as any)._id, {
      $set: { status: TalkRsvpStatus.CANCELLED },
    });

    if (
      (mine as any).status === TalkRsvpStatus.CONFIRMED &&
      talk.status === TalkStatus.SCHEDULED &&
      new Date(talk.startsAt).getTime() > Date.now()
    ) {
      const waitlisted = (await this.activeRsvps(talk._id)).filter(
        (r) => r.status === TalkRsvpStatus.WAITLISTED,
      );
      if (waitlisted.length > 0) {
        const promoted = waitlisted[0];
        await this.rsvpModel.findByIdAndUpdate(promoted._id, {
          $set: { status: TalkRsvpStatus.CONFIRMED },
        });
        try {
          await notificationsService.create(
            promoted.studentId.toString(),
            'TALK_PROMOTED',
            'A seat opened up for you',
            `A seat opened up in the ${talk.title} talk, and it's yours — you're confirmed.`,
            { talkId: talk._id.toString() },
            { entityType: 'talk', entityId: talk._id.toString() },
          );
        } catch {
          // The promotion stands; the notice is best-effort.
        }
      }
    }

    return this.mapTalk(talk, { id: studentUserId, role: Role.STUDENT });
  }

  /**
   * Cancel a talk — its host, or an ADMIN. Every student with an
   * active RSVP is notified (best-effort, one try per attendee; a
   * failed notice never un-cancels the talk).
   */
  async cancelTalk(
    talkId: string,
    requesterUserId: string,
    requesterRole: string,
    dto?: CancelTalkDto,
  ): Promise<any> {
    const talk = await this.findTalkOr404(talkId);
    if (
      requesterRole !== Role.ADMIN &&
      talk.hostId.toString() !== requesterUserId
    ) {
      throw new ForbiddenException(
        'Only the host of this talk can cancel it.',
      );
    }
    if (talk.status === TalkStatus.CANCELLED) {
      throw new BadRequestException(
        `The ${talk.title} talk is already cancelled.`,
      );
    }
    const reason = (dto?.reason || '').trim();
    const updated = await this.talkModel
      .findByIdAndUpdate(
        talk._id,
        {
          $set: {
            status: TalkStatus.CANCELLED,
            ...(reason ? { cancelReason: reason } : {}),
          },
        },
        { new: true },
      )
      .lean();

    const rsvps = await this.activeRsvps(talk._id);
    for (const r of rsvps) {
      try {
        await notificationsService.create(
          r.studentId.toString(),
          'TALK_CANCELLED',
          'A talk you RSVP’d to was cancelled',
          `The ${talk.title} talk has been cancelled by its host.${reason ? ` Reason: ${reason}` : ''}`,
          { talkId: talk._id.toString() },
          { entityType: 'talk', entityId: talk._id.toString() },
        );
      } catch {
        // One failed notice must not stop the rest.
      }
    }

    return this.mapTalk(updated, { id: requesterUserId, role: requesterRole });
  }
}

export const talksService = new TalksService();
