import { Types } from 'mongoose';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '../common/errors';
import {
  OpportunityModel,
  PlacementApplicationModel,
  UserModel,
} from '../database/models';
import { OpportunityStatus } from '../database/schemas/opportunity.schema';
import { PlacementStatus } from '../database/schemas/placement-application.schema';
import { notificationsService } from '../notifications/notifications.service';
import { CreateApplicationDto } from './dto/create-application.dto';

/**
 * Student-side placement applications (Programme Slice 1, 2026-11-30).
 *
 * Until this service existed, applications could be listed and
 * updated by placement officers but never CREATED — no route, in any
 * module, wrote a PlacementApplication. This service is the create
 * path, plus the two student reads the student Placements page and
 * the chatbot need. It writes the SAME PlacementApplication
 * collection the officer routes read (placement-officer.routes.ts),
 * so a new application simply appears in the officers' lists.
 *
 * Rules, enforced here (the routes only add auth + the STUDENT role
 * guard on top):
 *  - the student id ALWAYS comes from the authenticated requester —
 *    it is a method argument, never read from a request body;
 *  - the opportunity must exist (404 otherwise) and be ACTIVE —
 *    UPCOMING and CLOSED opportunities refuse with the reason;
 *  - one application per student per opportunity — a second apply is
 *    a 409 with the honest duplicate message (the schema has no
 *    unique index, so the check lives here);
 *  - the opportunity's posting officer is notified through
 *    notificationsService, the same pattern other services use. A
 *    notification failure never fails the application itself — the
 *    application is already saved, and failing the request would
 *    invite a retry that lands on the duplicate guard.
 */

function mapOpportunity(opp: any): any {
  if (!opp) return null;
  const { _id, __v, ...rest } = opp;
  return { ...rest, id: _id.toString() };
}

function mapApplication(app: any, opportunity: any): any {
  const { _id, __v, studentId, opportunityId, ...rest } = app;
  return {
    ...rest,
    id: _id.toString(),
    studentId: studentId?.toString(),
    opportunityId: opportunityId?.toString(),
    opportunity: mapOpportunity(opportunity),
  };
}

export class PlacementApplicationsService {
  private readonly opportunityModel = OpportunityModel;
  private readonly applicationModel = PlacementApplicationModel;
  private readonly userModel = UserModel;

  /** The opportunities a student may apply to right now: ACTIVE only, newest first. */
  async listActiveOpportunities(): Promise<any[]> {
    const rows = await this.opportunityModel
      .find({ status: OpportunityStatus.ACTIVE })
      .sort({ createdAt: -1 })
      .lean();
    return rows.map(mapOpportunity);
  }

  /**
   * Apply to one opportunity as the authenticated student. Returns
   * the created application with its opportunity joined in.
   */
  async apply(
    studentUserId: string,
    opportunityId: string,
    dto: CreateApplicationDto,
  ): Promise<any> {
    const opportunity = await this.opportunityModel
      .findById(new Types.ObjectId(opportunityId))
      .lean();
    if (!opportunity) {
      throw new NotFoundException(
        "We couldn't find that opportunity. It may have been removed.",
      );
    }
    if (opportunity.status !== OpportunityStatus.ACTIVE) {
      throw new BadRequestException(
        opportunity.status === OpportunityStatus.UPCOMING
          ? `The ${opportunity.title} opportunity at ${opportunity.company} hasn't opened for applications yet.`
          : `The ${opportunity.title} opportunity at ${opportunity.company} is closed for applications.`,
      );
    }

    const studentObjectId = new Types.ObjectId(studentUserId);
    const existing = await this.applicationModel
      .findOne({ studentId: studentObjectId, opportunityId: opportunity._id })
      .lean();
    if (existing) {
      throw new ConflictException(
        `You have already applied for the ${opportunity.title} opportunity at ${opportunity.company}.`,
      );
    }

    const application = new this.applicationModel({
      studentId: studentObjectId,
      opportunityId: opportunity._id,
      status: PlacementStatus.APPLIED,
      notes: (dto?.notes || '').trim(),
    });
    await application.save();

    // Notify the posting officer. Best-effort by design (see the
    // class comment): the application stands even if this fails.
    try {
      const student = await this.userModel.findById(studentObjectId).lean();
      const studentName =
        [student?.firstName, student?.lastName].filter(Boolean).join(' ').trim() ||
        'A student';
      await notificationsService.create(
        opportunity.postedBy.toString(),
        'NEW_APPLICATION',
        'New application received',
        `${studentName} applied for the ${opportunity.title} opportunity at ${opportunity.company}.`,
        {
          applicationId: application._id.toString(),
          opportunityId: opportunity._id.toString(),
        },
        {
          actorName: studentName,
          entityType: 'application',
          entityId: application._id.toString(),
        },
      );
    } catch {
      // The application is saved; a missed notification must not
      // turn a successful apply into an error the student retries.
    }

    return mapApplication(application.toObject(), opportunity);
  }

  /**
   * The requester's own applications, newest first, each with its
   * opportunity's current details joined in. Scoped by studentId —
   * another student's applications are never in the result, by
   * construction of the query.
   */
  async listMyApplications(studentUserId: string): Promise<any[]> {
    const rows = await this.applicationModel
      .find({ studentId: new Types.ObjectId(studentUserId) })
      .sort({ createdAt: -1 })
      .lean();
    if (rows.length === 0) return [];
    const opportunityIds: string[] = [
      ...new Set<string>(rows.map((r: any) => r.opportunityId.toString())),
    ];
    const opportunities = await this.opportunityModel
      .find({ _id: { $in: opportunityIds.map((id) => new Types.ObjectId(id)) } })
      .lean();
    const byId = new Map(opportunities.map((o: any) => [o._id.toString(), o]));
    return rows.map((r: any) => mapApplication(r, byId.get(r.opportunityId.toString())));
  }
}

export const placementApplicationsService = new PlacementApplicationsService();
