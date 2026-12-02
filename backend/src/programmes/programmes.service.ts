import { Types } from 'mongoose';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '../common/errors';
import {
  MentorProfileModel,
  ProgrammeEnrolmentModel,
  ProgrammeModel,
  UserModel,
} from '../database/models';
import { ProgrammeStatus } from '../database/schemas/programme.schema';
import { ProgrammeEnrolmentRole } from '../database/schemas/programme-enrolment.schema';
import { Role } from '../database/schemas/user.schema';
import { notificationsService } from '../notifications/notifications.service';
import { CreateProgrammeDto } from './dto/create-programme.dto';
import { UpdateProgrammeDto } from './dto/update-programme.dto';
import { CreateMilestoneDto } from './dto/create-milestone.dto';

/**
 * Programmes (Programme Slice 4, 2026-11-30) — the platform's
 * first institution-run structure: a themed cohort ("Placement
 * Season", "Research Mentorship") with a start, shared milestones,
 * and an end, run by the placement cell (PLACEMENT_OFFICER) or an
 * ADMIN. Students join as participants, mentors join as programme
 * mentors, and mentorship inside a programme runs through the
 * EXISTING requests flow — this module deliberately builds no
 * parallel matching or request system; the programme detail simply
 * surfaces its member mentors (with their mentor profile ids) so a
 * student can open a profile and request them the normal way.
 *
 * Rules, enforced here (the routes add auth + role guards on top):
 *  - the organiser is ALWAYS the authenticated requester — a
 *    method argument, never a request body field;
 *  - a programme's end date is on or after its start date, on
 *    create and on any date-changing update;
 *  - enrolment is open while a programme is UPCOMING or ACTIVE
 *    and closes when it is CLOSED — joining a CLOSED programme
 *    refuses with the reason;
 *  - one enrolment per user per programme — a second join is a
 *    409 with the honest duplicate message (the schema has no
 *    unique index, so the check lives here, as in placement);
 *  - leaving removes ONLY the caller's own enrolment (the delete
 *    is scoped by userId + programmeId);
 *  - milestones are organiser-managed: only the programme's own
 *    organiser, or an ADMIN, can add/remove them; members read
 *    them. Milestones are programme-level — there is no
 *    per-student completion state, and none is faked;
 *  - member STUDENT lists are returned only to the programme's
 *    organiser or an ADMIN; member mentors (names + profile ids)
 *    are part of the public programme detail, because finding
 *    them is the point of the programme. Counts are for everyone;
 *  - the organiser is notified when someone joins, through
 *    notificationsService — best-effort, the placement pattern: a
 *    notification failure never fails a saved enrolment.
 */

function fullName(user: any): string {
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
  return name || 'A member';
}

function mapMilestone(m: any): any {
  return { id: m._id.toString(), title: m.title, dueDate: m.dueDate };
}

function mapProgramme(p: any, counts?: { students: number; mentors: number }): any {
  const { _id, __v, createdBy, milestones, ...rest } = p;
  const sorted = [...(milestones || [])].sort(
    (a: any, b: any) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime(),
  );
  return {
    ...rest,
    id: _id.toString(),
    createdBy: createdBy?.toString(),
    milestones: sorted.map(mapMilestone),
    ...(counts
      ? {
          memberCounts: {
            students: counts.students,
            mentors: counts.mentors,
            total: counts.students + counts.mentors,
          },
        }
      : {}),
  };
}

export class ProgrammesService {
  private readonly programmeModel = ProgrammeModel;
  private readonly enrolmentModel = ProgrammeEnrolmentModel;
  private readonly userModel = UserModel;
  private readonly mentorProfileModel = MentorProfileModel;

  /** Member counts for a set of programmes, grouped in one read. */
  private async countsFor(
    programmeIds: string[],
  ): Promise<Map<string, { students: number; mentors: number }>> {
    const counts = new Map<string, { students: number; mentors: number }>();
    for (const id of programmeIds) counts.set(id, { students: 0, mentors: 0 });
    if (programmeIds.length === 0) return counts;
    const rows = await this.enrolmentModel
      .find({
        programmeId: { $in: programmeIds.map((id) => new Types.ObjectId(id)) },
      })
      .lean();
    for (const row of rows as any[]) {
      const entry = counts.get(row.programmeId.toString());
      if (!entry) continue;
      if (row.role === ProgrammeEnrolmentRole.MENTOR) entry.mentors += 1;
      else entry.students += 1;
    }
    return counts;
  }

  private async findProgrammeOr404(programmeId: string): Promise<any> {
    const programme = await this.programmeModel
      .findById(new Types.ObjectId(programmeId))
      .lean();
    if (!programme) {
      throw new NotFoundException(
        "We couldn't find that programme. It may have been removed.",
      );
    }
    return programme;
  }

  private assertOrganiser(programme: any, userId: string, role: string): void {
    if (role === Role.ADMIN) return;
    if (programme.createdBy.toString() === userId) return;
    throw new ForbiddenException(
      'Only the organiser of this programme can make that change.',
    );
  }

  /** Create a programme as the authenticated organiser. */
  async createProgramme(organiserUserId: string, dto: CreateProgrammeDto): Promise<any> {
    const start = new Date(dto.startDate);
    const end = new Date(dto.endDate);
    if (end.getTime() < start.getTime()) {
      throw new BadRequestException(
        'The end date must be on or after the start date.',
      );
    }
    const programme = new this.programmeModel({
      title: (dto.title || '').trim(),
      theme: (dto.theme || '').trim(),
      description: (dto.description || '').trim(),
      startDate: start,
      endDate: end,
      status: dto.status || ProgrammeStatus.UPCOMING,
      createdBy: new Types.ObjectId(organiserUserId),
      milestones: [],
    });
    await programme.save();
    return mapProgramme(programme.toObject(), { students: 0, mentors: 0 });
  }

  /** Every programme, newest first, with member counts. */
  async listProgrammes(): Promise<any[]> {
    const rows = await this.programmeModel.find({}).sort({ createdAt: -1 }).lean();
    const counts = await this.countsFor(rows.map((r: any) => r._id.toString()));
    return rows.map((r: any) => mapProgramme(r, counts.get(r._id.toString())));
  }

  /** The programmes one organiser runs (an ADMIN sees them all). */
  async listOrganisedProgrammes(organiserUserId: string, role: string): Promise<any[]> {
    const filter =
      role === Role.ADMIN ? {} : { createdBy: new Types.ObjectId(organiserUserId) };
    const rows = await this.programmeModel.find(filter).sort({ createdAt: -1 }).lean();
    const counts = await this.countsFor(rows.map((r: any) => r._id.toString()));
    return rows.map((r: any) => mapProgramme(r, counts.get(r._id.toString())));
  }

  /**
   * One programme in full: about, dates, status, milestones in
   * due-date order, member mentors by name (with the mentor
   * profile id a student needs to open the profile and send a
   * request the normal way), member counts, the organiser's name,
   * and the viewer's own enrolment when they have one. The member
   * STUDENT list is included only for the programme's organiser
   * or an ADMIN — everyone else gets counts, not names.
   */
  async getProgramme(
    programmeId: string,
    viewer?: { id: string; role: string },
  ): Promise<any> {
    const programme = await this.findProgrammeOr404(programmeId);
    const programmeObjectId = programme._id;
    const enrolments = await this.enrolmentModel
      .find({ programmeId: programmeObjectId })
      .sort({ createdAt: 1 })
      .lean();

    const counts = { students: 0, mentors: 0 };
    const mentorUserIds: string[] = [];
    const studentUserIds: string[] = [];
    for (const e of enrolments as any[]) {
      if (e.role === ProgrammeEnrolmentRole.MENTOR) {
        counts.mentors += 1;
        mentorUserIds.push(e.userId.toString());
      } else {
        counts.students += 1;
        studentUserIds.push(e.userId.toString());
      }
    }

    const memberUserIds = [...mentorUserIds, ...studentUserIds];
    const users = memberUserIds.length
      ? await this.userModel
          .find({ _id: { $in: memberUserIds.map((id) => new Types.ObjectId(id)) } })
          .lean()
      : [];
    const nameById = new Map((users as any[]).map((u) => [u._id.toString(), fullName(u)]));

    const mentorProfiles = mentorUserIds.length
      ? await this.mentorProfileModel
          .find({ userId: { $in: mentorUserIds.map((id) => new Types.ObjectId(id)) } })
          .lean()
      : [];
    const profileIdByUserId = new Map(
      (mentorProfiles as any[]).map((p) => [p.userId.toString(), p._id.toString()]),
    );

    const organiser = await this.userModel
      .findById(programme.createdBy)
      .lean();

    const detail: any = {
      ...mapProgramme(programme, counts),
      organiser: {
        userId: programme.createdBy.toString(),
        name: fullName(organiser),
      },
      mentors: mentorUserIds.map((userId) => ({
        userId,
        name: nameById.get(userId) || 'A mentor',
        mentorProfileId: profileIdByUserId.get(userId) || null,
      })),
      viewerEnrolment: null,
    };

    const viewerIsOrganiser =
      !!viewer &&
      (viewer.role === Role.ADMIN || programme.createdBy.toString() === viewer.id);
    if (viewerIsOrganiser) {
      detail.students = studentUserIds.map((userId) => ({
        userId,
        name: nameById.get(userId) || 'A student',
      }));
    }

    if (viewer) {
      const mine = (enrolments as any[]).find(
        (e) => e.userId.toString() === viewer.id,
      );
      if (mine) {
        detail.viewerEnrolment = {
          role: mine.role,
          joinedAt: mine.createdAt,
        };
      }
    }

    return detail;
  }

  /** The programmes the requester has joined, newest join first. */
  async listMyProgrammes(userId: string): Promise<any[]> {
    const enrolments = await this.enrolmentModel
      .find({ userId: new Types.ObjectId(userId) })
      .sort({ createdAt: -1 })
      .lean();
    if (enrolments.length === 0) return [];
    const programmeIds = (enrolments as any[]).map((e) => e.programmeId.toString());
    const programmes = await this.programmeModel
      .find({ _id: { $in: programmeIds.map((id) => new Types.ObjectId(id)) } })
      .lean();
    const byId = new Map((programmes as any[]).map((p) => [p._id.toString(), p]));
    const counts = await this.countsFor(programmeIds);
    return (enrolments as any[])
      .filter((e) => byId.has(e.programmeId.toString()))
      .map((e) => ({
        ...mapProgramme(byId.get(e.programmeId.toString()), counts.get(e.programmeId.toString())),
        myRole: e.role,
        joinedAt: e.createdAt,
      }));
  }

  /**
   * Join a programme as the authenticated student or mentor (the
   * route guard admits only those two roles). Open while the
   * programme is UPCOMING or ACTIVE; CLOSED refuses. One
   * enrolment per user per programme.
   */
  async joinProgramme(
    userId: string,
    role: string,
    programmeId: string,
  ): Promise<any> {
    const programme = await this.findProgrammeOr404(programmeId);
    if (programme.status === ProgrammeStatus.CLOSED) {
      throw new BadRequestException(
        `The ${programme.title} programme is closed, so it isn't taking new members.`,
      );
    }
    const enrolmentRole =
      role === Role.MENTOR
        ? ProgrammeEnrolmentRole.MENTOR
        : ProgrammeEnrolmentRole.STUDENT;
    const userObjectId = new Types.ObjectId(userId);
    const existing = await this.enrolmentModel
      .findOne({ programmeId: programme._id, userId: userObjectId })
      .lean();
    if (existing) {
      throw new ConflictException(
        `You have already joined the ${programme.title} programme.`,
      );
    }
    const enrolment = new this.enrolmentModel({
      programmeId: programme._id,
      userId: userObjectId,
      role: enrolmentRole,
    });
    await enrolment.save();

    // Notify the organiser. Best-effort by design (see the class
    // comment): the enrolment stands even if this fails.
    try {
      const joiner = await this.userModel.findById(userObjectId).lean();
      const joinerName = fullName(joiner);
      const asWhat = enrolmentRole === ProgrammeEnrolmentRole.MENTOR ? 'a mentor' : 'a student';
      await notificationsService.create(
        programme.createdBy.toString(),
        'PROGRAMME_JOINED',
        'New programme member',
        `${joinerName} joined the ${programme.title} programme as ${asWhat}.`,
        { programmeId: programme._id.toString() },
        {
          actorName: joinerName,
          entityType: 'programme',
          entityId: programme._id.toString(),
        },
      );
    } catch {
      // The enrolment is saved; a missed notification must not
      // turn a successful join into an error the member retries.
    }

    return this.getProgramme(programme._id.toString(), { id: userId, role });
  }

  /**
   * Leave a programme: removes ONLY the caller's own enrolment
   * (the lookup and the delete are both scoped by userId +
   * programmeId). Not a member → an honest 404, never a silent
   * success.
   */
  async leaveProgramme(userId: string, programmeId: string): Promise<any> {
    const programme = await this.findProgrammeOr404(programmeId);
    const userObjectId = new Types.ObjectId(userId);
    const existing = await this.enrolmentModel
      .findOne({ programmeId: programme._id, userId: userObjectId })
      .lean();
    if (!existing) {
      throw new NotFoundException(
        `You are not a member of the ${programme.title} programme.`,
      );
    }
    await this.enrolmentModel.deleteOne({
      programmeId: programme._id,
      userId: userObjectId,
    });
    return {
      success: true,
      message: `You have left the ${programme.title} programme.`,
    };
  }

  /** Edit a programme — its organiser or an ADMIN only. */
  async updateProgramme(
    organiserUserId: string,
    organiserRole: string,
    programmeId: string,
    dto: UpdateProgrammeDto,
  ): Promise<any> {
    const programme = await this.findProgrammeOr404(programmeId);
    this.assertOrganiser(programme, organiserUserId, organiserRole);
    const data: any = {};
    if (dto.title !== undefined) data.title = dto.title.trim();
    if (dto.theme !== undefined) data.theme = dto.theme.trim();
    if (dto.description !== undefined) data.description = dto.description.trim();
    if (dto.status !== undefined) data.status = dto.status;
    if (dto.startDate !== undefined) data.startDate = new Date(dto.startDate);
    if (dto.endDate !== undefined) data.endDate = new Date(dto.endDate);
    const start = data.startDate || programme.startDate;
    const end = data.endDate || programme.endDate;
    if (new Date(end).getTime() < new Date(start).getTime()) {
      throw new BadRequestException(
        'The end date must be on or after the start date.',
      );
    }
    if (Object.keys(data).length === 0) {
      throw new BadRequestException('Nothing to update.');
    }
    const updated = await this.programmeModel
      .findByIdAndUpdate(programme._id, { $set: data }, { new: true })
      .lean();
    const counts = await this.countsFor([programme._id.toString()]);
    return mapProgramme(updated, counts.get(programme._id.toString()));
  }

  /** Add a milestone — the programme's organiser or an ADMIN only. */
  async addMilestone(
    organiserUserId: string,
    organiserRole: string,
    programmeId: string,
    dto: CreateMilestoneDto,
  ): Promise<any> {
    const programme = await this.findProgrammeOr404(programmeId);
    this.assertOrganiser(programme, organiserUserId, organiserRole);
    const updated = await this.programmeModel
      .findByIdAndUpdate(
        programme._id,
        {
          $push: {
            milestones: {
              title: (dto.title || '').trim(),
              dueDate: new Date(dto.dueDate),
            },
          },
        },
        { new: true },
      )
      .lean();
    const counts = await this.countsFor([programme._id.toString()]);
    return mapProgramme(updated, counts.get(programme._id.toString()));
  }

  /** Remove one milestone — the programme's organiser or an ADMIN only. */
  async removeMilestone(
    organiserUserId: string,
    organiserRole: string,
    programmeId: string,
    milestoneId: string,
  ): Promise<any> {
    const programme = await this.findProgrammeOr404(programmeId);
    this.assertOrganiser(programme, organiserUserId, organiserRole);
    const exists = (programme.milestones || []).some(
      (m: any) => m._id.toString() === milestoneId,
    );
    if (!exists) {
      throw new NotFoundException(
        "We couldn't find that milestone on this programme.",
      );
    }
    const updated = await this.programmeModel
      .findByIdAndUpdate(
        programme._id,
        { $pull: { milestones: { _id: new Types.ObjectId(milestoneId) } } },
        { new: true },
      )
      .lean();
    const counts = await this.countsFor([programme._id.toString()]);
    return mapProgramme(updated, counts.get(programme._id.toString()));
  }
}

export const programmesService = new ProgrammesService();
