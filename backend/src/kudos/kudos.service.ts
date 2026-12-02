import { Types } from 'mongoose';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '../common/errors';
import {
  KudosModel,
  MentorshipModel,
  MentorProfileModel,
  StudentProfileModel,
  UserModel,
} from '../database/models';
import { MentorshipStatus } from '../database/schemas/mentorship.schema';
import { notificationsService } from '../notifications/notifications.service';
import { CreateKudosDto } from './dto/create-kudos.dto';

/**
 * Kudos (Programme Slice 5, 2026-11-30) — a short public
 * appreciation a student leaves on a mentor's profile.
 *
 * Rules, enforced here (the routes add auth + role guards):
 *  - a kudos stands on a REAL mentorship: the service looks the
 *    Mentorship collection up for one between the student's own
 *    profile and this mentor whose status says they actually
 *    worked together — ACTIVE (running), PAUSED (running, on a
 *    break), or COMPLETED (ran its course). A mentorship that
 *    was CANCELLED before it began, and the derived AT_RISK /
 *    INACTIVE engagement states, do not qualify on their own;
 *    with no qualifying mentorship the answer is an honest 403,
 *    never a silent write;
 *  - ONE kudos per mentorship (a lookup on the stored
 *    mentorshipId — the schema has no unique index, so the
 *    guard lives here, as in programmes / placement). A student
 *    with two mentorships with the same mentor (rare, but the
 *    data allows it) can thank them once per mentorship; the
 *    duplicate refusal says how to redo one (delete, then write
 *    a new one);
 *  - the student can delete their OWN kudos (the delete is
 *    scoped by studentId — someone else's kudos is a 404);
 *  - the mentor can hide/unhide kudos on their OWN profile
 *    (scoped by their own resolved profile id). Hidden kudos
 *    never render on the public or in-app profile; the mentor's
 *    own received list shows them, marked hidden;
 *  - the mentor is notified on a new kudos — best-effort, the
 *    platform pattern: the kudos stands even if the notice
 *    fails.
 */

/** Mentorship statuses that mean the two genuinely worked together. */
export const KUDOS_ELIGIBLE_MENTORSHIP_STATUSES = [
  MentorshipStatus.ACTIVE,
  MentorshipStatus.PAUSED,
  MentorshipStatus.COMPLETED,
];

function fullName(user: any): string {
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
  return name || 'A member';
}

function mapKudos(k: any, studentName?: string): any {
  return {
    id: k._id.toString(),
    mentorProfileId: k.mentorProfileId.toString(),
    studentId: k.studentId.toString(),
    ...(studentName ? { studentName } : {}),
    mentorshipId: k.mentorshipId.toString(),
    text: k.text,
    hidden: !!k.hidden,
    createdAt: k.createdAt,
  };
}

export class KudosService {
  private readonly kudosModel = KudosModel;
  private readonly mentorshipModel = MentorshipModel;
  private readonly mentorProfileModel = MentorProfileModel;
  private readonly studentProfileModel = StudentProfileModel;
  private readonly userModel = UserModel;

  private async findMentorProfileOr404(mentorProfileId: string): Promise<any> {
    const profile = await this.mentorProfileModel
      .findById(new Types.ObjectId(mentorProfileId))
      .lean();
    if (!profile) {
      throw new NotFoundException(
        "We couldn't find that mentor. They may no longer be on Mentorly.",
      );
    }
    return profile;
  }

  /**
   * The qualifying mentorship between a student (by user id) and
   * a mentor profile, or null. The student's profile is resolved
   * from their user id — a caller without a student profile has
   * no mentorships and gets null, never an error leak.
   */
  async findEligibleMentorship(
    studentUserId: string,
    mentorProfileId: string,
  ): Promise<any | null> {
    const studentProfile = await this.studentProfileModel
      .findOne({ userId: new Types.ObjectId(studentUserId) })
      .lean();
    if (!studentProfile) return null;
    const mentorship = await this.mentorshipModel
      .findOne({
        studentProfileId: (studentProfile as any)._id,
        mentorProfileId: new Types.ObjectId(mentorProfileId),
        status: { $in: KUDOS_ELIGIBLE_MENTORSHIP_STATUSES },
      })
      .lean();
    return mentorship || null;
  }

  /** Leave kudos as the authenticated student. */
  async giveKudos(
    studentUserId: string,
    mentorProfileId: string,
    dto: CreateKudosDto,
  ): Promise<any> {
    const profile = await this.findMentorProfileOr404(mentorProfileId);
    const mentorship = await this.findEligibleMentorship(
      studentUserId,
      mentorProfileId,
    );
    if (!mentorship) {
      throw new ForbiddenException(
        'Kudos are for a mentor you have worked with — you don’t have a mentorship with this mentor yet.',
      );
    }
    const existing = await this.kudosModel
      .findOne({ mentorshipId: (mentorship as any)._id })
      .lean();
    if (existing) {
      throw new ConflictException(
        'You’ve already left kudos for this mentorship — thank you! If you’d like to say it differently, delete that one first and write a new one.',
      );
    }
    const text = (dto.text || '').trim();
    if (!text) {
      throw new BadRequestException('Kudos text can’t be empty.');
    }
    const kudos = new this.kudosModel({
      mentorProfileId: (profile as any)._id,
      studentId: new Types.ObjectId(studentUserId),
      mentorshipId: (mentorship as any)._id,
      text,
      hidden: false,
    });
    await kudos.save();

    // Notify the mentor — best-effort (see the class comment).
    try {
      const student = await this.userModel
        .findById(new Types.ObjectId(studentUserId))
        .lean();
      const studentName = fullName(student);
      await notificationsService.create(
        (profile as any).userId.toString(),
        'KUDOS_RECEIVED',
        'You received kudos',
        `${studentName} left you kudos: “${text}”`,
        { mentorProfileId: (profile as any)._id.toString() },
        {
          actorName: studentName,
          entityType: 'mentor',
          entityId: (profile as any)._id.toString(),
        },
      );
    } catch {
      // The kudos is saved; the notice is best-effort.
    }

    const student = await this.userModel
      .findById(new Types.ObjectId(studentUserId))
      .lean();
    return mapKudos(kudos.toObject(), fullName(student));
  }

  /**
   * The kudos on a mentor's profile as others see them: visible
   * (not hidden) only, newest first, with the giving students'
   * names. When the viewer is a student, `viewerState` says —
   * from the real mentorship check, not a guess — whether they
   * can give kudos here and whether they already have.
   */
  async listForMentor(
    mentorProfileId: string,
    viewer?: { id: string; role: string },
  ): Promise<any> {
    await this.findMentorProfileOr404(mentorProfileId);
    const rows = await this.kudosModel
      .find({
        mentorProfileId: new Types.ObjectId(mentorProfileId),
        hidden: false,
      })
      .sort({ createdAt: -1 })
      .lean();
    const studentIds = (rows as any[]).map((k) => k.studentId.toString());
    const users = studentIds.length
      ? await this.userModel
          .find({ _id: { $in: studentIds.map((id) => new Types.ObjectId(id)) } })
          .lean()
      : [];
    const nameById = new Map(
      (users as any[]).map((u) => [u._id.toString(), fullName(u)]),
    );
    const kudos = (rows as any[]).map((k) =>
      mapKudos(k, nameById.get(k.studentId.toString()) || 'A student'),
    );

    const result: any = { kudos };
    if (viewer && viewer.role === 'STUDENT') {
      const mentorship = await this.findEligibleMentorship(
        viewer.id,
        mentorProfileId,
      );
      if (!mentorship) {
        result.viewerState = { canGive: false, alreadyGiven: false };
      } else {
        const existing = await this.kudosModel
          .findOne({ mentorshipId: (mentorship as any)._id })
          .lean();
        result.viewerState = existing
          ? {
              canGive: false,
              alreadyGiven: true,
              kudosId: (existing as any)._id.toString(),
            }
          : { canGive: true, alreadyGiven: false };
      }
    }
    return result;
  }

  /** Every kudos on the mentor's OWN profile, hidden ones included. */
  async listMineForMentor(mentorUserId: string): Promise<any> {
    const profile = await this.mentorProfileModel
      .findOne({ userId: new Types.ObjectId(mentorUserId) })
      .lean();
    if (!profile) {
      throw new NotFoundException('Mentor profile not found');
    }
    const rows = await this.kudosModel
      .find({ mentorProfileId: (profile as any)._id })
      .sort({ createdAt: -1 })
      .lean();
    const studentIds = (rows as any[]).map((k) => k.studentId.toString());
    const users = studentIds.length
      ? await this.userModel
          .find({ _id: { $in: studentIds.map((id) => new Types.ObjectId(id)) } })
          .lean()
      : [];
    const nameById = new Map(
      (users as any[]).map((u) => [u._id.toString(), fullName(u)]),
    );
    return {
      kudos: (rows as any[]).map((k) =>
        mapKudos(k, nameById.get(k.studentId.toString()) || 'A student'),
      ),
    };
  }

  /** Delete the caller's OWN kudos (scoped by studentId). */
  async deleteKudos(kudosId: string, studentUserId: string): Promise<any> {
    const deleted = await this.kudosModel.findOneAndDelete({
      _id: new Types.ObjectId(kudosId),
      studentId: new Types.ObjectId(studentUserId),
    });
    if (!deleted) {
      throw new NotFoundException(
        "We couldn't find that kudos, or it isn't yours to delete.",
      );
    }
    return { deleted: true, id: kudosId };
  }

  /** Hide/unhide a kudos on the mentor's OWN profile only. */
  async setHidden(
    kudosId: string,
    mentorUserId: string,
    hidden: boolean,
  ): Promise<any> {
    const profile = await this.mentorProfileModel
      .findOne({ userId: new Types.ObjectId(mentorUserId) })
      .lean();
    if (!profile) {
      throw new NotFoundException('Mentor profile not found');
    }
    const updated = await this.kudosModel
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(kudosId),
          mentorProfileId: (profile as any)._id,
        },
        { $set: { hidden } },
        { new: true },
      )
      .lean();
    if (!updated) {
      throw new NotFoundException(
        "We couldn't find that kudos on your profile.",
      );
    }
    const student = await this.userModel
      .findById((updated as any).studentId)
      .lean();
    return mapKudos(updated, fullName(student));
  }
}

export const kudosService = new KudosService();
