import { Types } from 'mongoose';
import { NotFoundException } from '../common/errors';
import {
  AuditLogModel,
  FeedbackModel,
  KudosModel,
  MentorshipModel,
  MentorshipRequestModel,
  MentorProfileModel,
  StudentProfileModel,
  UserModel,
} from '../database/models';
import { MentorshipStatus } from '../database/schemas/mentorship.schema';
import { RequestStatus } from '../database/schemas/mentorship-request.schema';

/**
 * Public mentor profiles (Programme Slice 5, 2026-11-30) — the
 * read behind the shareable, no-login /mentors/:id page.
 *
 * The payload is a WHITELIST built field by field from the
 * mentor's profile — the same public-facing content the in-app
 * profile shows (name, headline, company, industry, expertise,
 * mentoring areas, bio) — plus aggregates computed at read time
 * from data that genuinely exists:
 *  - mentorship counts, from the Mentorship collection;
 *  - feedback received: the count and average rating of the
 *    feedback STUDENTS submitted on this mentor's mentorships
 *    (feedback is per-mentorship and either participant can
 *    submit, so only rows whose submitter is that mentorship's
 *    student count as feedback ABOUT the mentor);
 *  - the visible kudos on the profile (hidden ones never leave
 *    the server);
 *  - a response-time line, ONLY when it can be computed from
 *    real decision records (see responseBadge below).
 * Nothing else is in the payload: no email, no phone, no Clerk
 * id, no embedding, no verification internals — those fields are
 * never read here, so they cannot leak.
 *
 * The mentor's own profileVisibility switch decides whether any
 * of this is served at all: when it is off, the read returns
 * only { id, isPublic: false } — not even the name — and the
 * page shows its honest "this profile isn't public" state.
 */

function fullName(user: any): string {
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
  return name || 'A mentor';
}

/** The smallest sample a response-time line may be computed from. */
export const RESPONSE_BADGE_MIN_SAMPLE = 3;

export class PublicProfilesService {
  private readonly mentorProfileModel = MentorProfileModel;
  private readonly userModel = UserModel;
  private readonly mentorshipModel = MentorshipModel;
  private readonly studentProfileModel = StudentProfileModel;
  private readonly feedbackModel = FeedbackModel;
  private readonly requestModel = MentorshipRequestModel;
  private readonly auditLogModel = AuditLogModel;
  private readonly kudosModel = KudosModel;

  /**
   * "Usually responds within …", computed from REAL decision
   * records — or null when the data cannot support it.
   *
   * Why the audit log: a mentorship request row carries only
   * createdAt/updatedAt, and updatedAt is NOT the decision time
   * (the background AI refinement writes to the same row while
   * it waits). What does record the decision moment is the
   * audit log: requestsService.accept/decline write an
   * ACCEPT_REQUEST / DECLINE_REQUEST row, timestamped, naming
   * the request, at the moment the mentor decides. Response
   * time per request = that row's createdAt − the request's
   * createdAt; the line reports the MEDIAN across the mentor's
   * decided requests, and only with at least
   * RESPONSE_BADGE_MIN_SAMPLE of them.
   */
  private async responseBadge(mentorProfileId: any): Promise<string | null> {
    const requests = await this.requestModel
      .find({
        mentorId: mentorProfileId,
        status: { $in: [RequestStatus.ACCEPTED, RequestStatus.DECLINED] },
      })
      .lean();
    const decided = (requests as any[]).filter((r) => r?.createdAt);
    if (decided.length < RESPONSE_BADGE_MIN_SAMPLE) return null;

    const byId = new Map(decided.map((r) => [r._id.toString(), r]));
    const auditRows = await this.auditLogModel
      .find({
        action: { $in: ['ACCEPT_REQUEST', 'DECLINE_REQUEST'] },
        entity: 'MentorshipRequest',
        entityId: { $in: decided.map((r) => r._id.toString()) },
      })
      .lean();

    const hours: number[] = [];
    for (const row of auditRows as any[]) {
      const request = byId.get(String(row.entityId));
      if (!request || !row.createdAt) continue;
      const diffMs =
        new Date(row.createdAt).getTime() - new Date(request.createdAt).getTime();
      if (diffMs > 0) hours.push(diffMs / 3_600_000);
    }
    if (hours.length < RESPONSE_BADGE_MIN_SAMPLE) return null;

    hours.sort((a, b) => a - b);
    const mid = Math.floor(hours.length / 2);
    const median = hours.length % 2 === 1 ? hours[mid] : (hours[mid - 1] + hours[mid]) / 2;
    if (median <= 24) return 'Usually responds within a day';
    if (median <= 48) return 'Usually responds within ~2 days';
    return `Usually responds within ~${Math.ceil(median / 24)} days`;
  }

  /** Feedback ABOUT this mentor: student-submitted rows on their mentorships. */
  private async feedbackReceived(
    mentorships: any[],
  ): Promise<{ count: number; averageRating: number | null }> {
    if (mentorships.length === 0) return { count: 0, averageRating: null };
    const studentProfileIds = Array.from(
      new Set(mentorships.map((m) => m.studentProfileId.toString())),
    );
    const studentProfiles = await this.studentProfileModel
      .find({ _id: { $in: studentProfileIds.map((id) => new Types.ObjectId(id)) } })
      .lean();
    const studentUserByProfile = new Map(
      (studentProfiles as any[]).map((p) => [p._id.toString(), p.userId.toString()]),
    );
    const studentUserByMentorship = new Map(
      mentorships.map((m) => [
        m._id.toString(),
        studentUserByProfile.get(m.studentProfileId.toString()),
      ]),
    );
    const rows = await this.feedbackModel
      .find({
        mentorshipId: {
          $in: mentorships.map((m) => m._id),
        },
      })
      .lean();
    const received = (rows as any[]).filter(
      (f) =>
        studentUserByMentorship.get(f.mentorshipId.toString()) ===
        f.submitterId.toString(),
    );
    if (received.length === 0) return { count: 0, averageRating: null };
    const average =
      received.reduce((sum, f) => sum + (Number(f.rating) || 0), 0) /
      received.length;
    return {
      count: received.length,
      averageRating: Math.round(average * 10) / 10,
    };
  }

  /** The public profile payload for one mentor profile id. */
  async getPublicMentorProfile(mentorProfileId: string): Promise<any> {
    const profile = await this.mentorProfileModel
      .findById(new Types.ObjectId(mentorProfileId))
      .lean();
    if (!profile) {
      throw new NotFoundException(
        "We couldn't find that mentor. They may no longer be on Mentorly.",
      );
    }

    if ((profile as any).profileVisibility !== true) {
      return { id: (profile as any)._id.toString(), isPublic: false };
    }

    const user = await this.userModel
      .findById((profile as any).userId)
      .lean();

    const mentorships = await this.mentorshipModel
      .find({ mentorProfileId: (profile as any)._id })
      .lean();
    const mentorshipRows = mentorships as any[];
    const feedback = await this.feedbackReceived(mentorshipRows);
    const badge = await this.responseBadge((profile as any)._id);

    const kudosRows = await this.kudosModel
      .find({
        mentorProfileId: (profile as any)._id,
        hidden: false,
      })
      .sort({ createdAt: -1 })
      .lean();
    const kudosStudentIds = (kudosRows as any[]).map((k) =>
      k.studentId.toString(),
    );
    const kudosStudents = kudosStudentIds.length
      ? await this.userModel
          .find({
            _id: { $in: kudosStudentIds.map((id) => new Types.ObjectId(id)) },
          })
          .lean()
      : [];
    const kudosNameById = new Map(
      (kudosStudents as any[]).map((u) => [u._id.toString(), fullName(u)]),
    );

    const p: any = profile;
    return {
      id: p._id.toString(),
      isPublic: true,
      firstName: (user as any)?.firstName || '',
      lastName: (user as any)?.lastName || '',
      // Only a real uploaded avatar — never a placeholder image.
      avatar: (user as any)?.avatar || null,
      headline: p.currentDesignation,
      company: p.currentCompany,
      industry: p.industry,
      expertise: p.expertise || [],
      mentoringAreas: p.mentoringAreas || [],
      bio: p.bio || '',
      careerSummary: p.careerSummary || '',
      programme: p.programme,
      graduationYear: p.graduationYear,
      yearsOfExperience: p.yearsOfExperience,
      acceptingMentees:
        !!p.acceptingMentees && p.currentMenteesCount < p.maxCapacity,
      slotsLeft: Math.max(0, p.maxCapacity - p.currentMenteesCount),
      mentorshipsCount: mentorshipRows.length,
      completedMentorshipsCount: mentorshipRows.filter(
        (m) => m.status === MentorshipStatus.COMPLETED,
      ).length,
      feedbackReceived: feedback,
      ...(badge ? { responseBadge: badge } : {}),
      kudos: (kudosRows as any[]).map((k) => ({
        id: k._id.toString(),
        studentName: kudosNameById.get(k.studentId.toString()) || 'A student',
        text: k.text,
        createdAt: k.createdAt,
      })),
    };
  }
}

export const publicProfilesService = new PublicProfilesService();
