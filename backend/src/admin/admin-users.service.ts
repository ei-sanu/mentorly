import { BadRequestException, NotFoundException } from '../common/errors';
import {
  UserModel,
  StudentProfileModel,
  MentorProfileModel,
  AlumniVerificationModel,
  AvailabilityModel,
  MentorLeaveModel,
  CalendarNoteModel,
  NotificationModel,
  SkillRoadmapModel,
  CalendarIntegrationModel,
} from '../database/models';
import { Role } from '../database/schemas/user.schema';
import { usersService } from '../users/users.service';
import { studentsService } from '../students/students.service';
import { mentorsService } from '../mentors/mentors.service';
import { auditService } from '../audit/audit.service';
import { AdminUpdateUserDto } from './dto/admin-update-user.dto';

/**
 * (2026-12-01) Admin user management — the write surface behind
 * /admin/users/* (all routes ADMIN-only; see admin.routes.ts).
 *
 * Rules implemented here (also recorded in the slice audit):
 *
 * · EDIT — fields are routed to the SAME service methods the
 *   self-service routes (and the chatbot profile actions) use:
 *   usersService.update for the name, mentorsService.updateProfile
 *   for a mentor's profile, studentsService.updateProfile /
 *   updateCareer for a student's. The AdminUpdateUserDto whitelist
 *   is enforced by validateBody before this service runs, so no
 *   arbitrary field can be written — there is no raw $set of the
 *   request body anywhere in this file.
 *
 * · ROLE CHANGE — changing a role never fabricates verification.
 *   When the target role is STUDENT or MENTOR, the matching profile
 *   is ensured through the profile service's own create-if-missing
 *   path (the same empty shell a profile update creates); a mentor
 *   created this way is verificationStatus PENDING and status
 *   INACTIVE — exactly like a fresh onboarding mentor — and NO
 *   AlumniVerification record is created (there is no submitted
 *   data to verify). The previous role's profile document is left
 *   in place; only the current role's profile is read by the app.
 *   Onboarding status is left alone, with one exception: a PENDING
 *   account ("no role chosen yet") moved to ALUMNI_OFFICER,
 *   PLACEMENT_OFFICER or ADMIN is marked APPROVED, because those
 *   roles have no self-service onboarding to complete and the
 *   account would otherwise be stranded on a form it cannot submit.
 *   A PENDING account moved to STUDENT/MENTOR keeps its status so
 *   the person still completes onboarding (and their own submitted
 *   choice there is what finally stands).
 *
 * · BAN — sets `banned` (+ optional reason) on the user record.
 *   Enforcement lives in requireAuth (403 on every authenticated
 *   route). Banning deletes nothing; unbanning restores access
 *   exactly as it was.
 *
 * · DELETE — hard delete with this cascade: the User document, the
 *   StudentProfile and MentorProfile documents, the mentor's
 *   AlumniVerification records, availability slots and leaves, and
 *   the account's own private data (calendar notes, notifications,
 *   skill roadmap, stored Google Calendar integration). Everything
 *   the person created WITH other people — mentorships, requests,
 *   sessions, goals, feedback, messages, Q&A posts, kudos, talk
 *   RSVPs, programme enrolments, placement applications — is NOT
 *   deleted: it stays for the other participants, with the deleted
 *   user's id left dangling (the platform already renders missing
 *   authors defensively). The Clerk identity itself is outside the
 *   backend's reach: deleting here removes the platform account;
 *   the Clerk user can be removed from the Clerk dashboard.
 *
 * · SELF-GUARDS — an admin can never ban, delete, or change the
 *   role of their OWN account (lockout protection). Editing your
 *   own profile fields is allowed (it is the same write as /me).
 *
 * · AUDIT — every write is logged through auditService
 *   (ADMIN_UPDATE_USER / ADMIN_CHANGE_ROLE / ADMIN_BAN_USER /
 *   ADMIN_UNBAN_USER / ADMIN_DELETE_USER). For a delete, the audit
 *   entry (with an email/role snapshot) is written BEFORE the
 *   cascade runs, so the trail survives the account.
 */

const USER_FIELDS: Array<keyof AdminUpdateUserDto> = ['firstName', 'lastName'];

const MENTOR_ONLY_FIELDS: Array<keyof AdminUpdateUserDto> = [
  'currentCompany',
  'currentDesignation',
  'yearsOfExperience',
  'industry',
  'expertise',
  'mentoringAreas',
  'bio',
  'careerSummary',
  'maxCapacity',
  'acceptingMentees',
];

const SHARED_PROFILE_FIELDS: Array<keyof AdminUpdateUserDto> = [
  'graduationYear',
  'programme',
  'profileVisibility',
];

const STUDENT_PROFILE_FIELDS: Array<keyof AdminUpdateUserDto> = [
  'programme',
  'school',
  'yearOfStudy',
  'graduationYear',
  'interests',
  'mentoringNeeds',
  'preferredFrequency',
  'profileVisibility',
];

const STUDENT_CAREER_FIELDS: Array<keyof AdminUpdateUserDto> = [
  'careerGoals',
  'targetRole',
  'targetIndustry',
  'currentSkills',
];

const STUDENT_ONLY_FIELDS: Array<keyof AdminUpdateUserDto> = [
  'school',
  'yearOfStudy',
  'interests',
  'mentoringNeeds',
  'preferredFrequency',
  'careerGoals',
  'targetRole',
  'targetIndustry',
  'currentSkills',
];

function pick(dto: AdminUpdateUserDto, fields: Array<keyof AdminUpdateUserDto>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const field of fields) {
    if ((dto as any)[field] !== undefined) out[field] = (dto as any)[field];
  }
  return out;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface ListUsersQuery {
  q?: string;
  role?: string;
  onboardingStatus?: string;
  banned?: string;
  page?: string;
  limit?: string;
}

export class AdminUsersService {
  private readonly userModel = UserModel;
  private readonly studentProfileModel = StudentProfileModel;
  private readonly mentorProfileModel = MentorProfileModel;
  private readonly verificationModel = AlumniVerificationModel;
  private readonly availabilityModel = AvailabilityModel;
  private readonly mentorLeaveModel = MentorLeaveModel;
  private readonly calendarNoteModel = CalendarNoteModel;
  private readonly notificationModel = NotificationModel;
  private readonly roadmapModel = SkillRoadmapModel;
  private readonly calendarIntegrationModel = CalendarIntegrationModel;

  private toListRow(u: any) {
    return {
      id: u._id.toString(),
      firstName: u.firstName,
      lastName: u.lastName,
      name: `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim(),
      email: u.email,
      role: u.role,
      status: u.status,
      onboardingStatus: u.onboardingStatus,
      verificationStatus: u.verificationStatus,
      banned: !!u.banned,
      banReason: u.banReason ?? null,
      bannedAt: u.bannedAt ?? null,
      phone: u.phone ?? null,
      createdAt: u.createdAt,
      updatedAt: u.updatedAt,
    };
  }

  /**
   * Search (name/email substring, case-insensitive), filter by role,
   * onboarding status and banned flag, newest first. Pagination is
   * capped: limit defaults to 50 and can never exceed 100.
   */
  async listUsers(query: ListUsersQuery): Promise<any> {
    const filter: Record<string, any> = {};

    if (query.role) {
      if (!Object.values(Role).includes(query.role as Role)) {
        throw new BadRequestException(`Unknown role filter: ${query.role}`);
      }
      filter.role = query.role;
    }
    if (query.onboardingStatus) {
      filter.onboardingStatus = query.onboardingStatus;
    }
    if (query.banned === 'true') filter.banned = true;
    if (query.banned === 'false') filter.banned = { $ne: true };

    const q = (query.q || '').trim();
    if (q) {
      const rx = { $regex: escapeRegExp(q), $options: 'i' };
      filter.$or = [{ firstName: rx }, { lastName: rx }, { email: rx }];
    }

    const pageRaw = parseInt(query.page || '1', 10);
    const page = Number.isFinite(pageRaw) && pageRaw > 0 ? pageRaw : 1;
    const limitRaw = parseInt(query.limit || '50', 10);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 100) : 50;

    const total = await this.userModel.countDocuments(filter);
    const rows = await this.userModel
      .find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();

    return {
      items: rows.map((u: any) => this.toListRow(u)),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  /** Full detail: the usersService.findOne shape (user + role profile + completion), with ban state normalised. */
  async getUserDetail(id: string): Promise<any> {
    const detail = await usersService.findOne(id);
    return {
      ...detail,
      banned: !!detail.banned,
      banReason: detail.banReason ?? null,
      bannedAt: detail.bannedAt ?? null,
      bannedBy: detail.bannedBy ?? null,
    };
  }

  private async requireUser(id: string): Promise<any> {
    const user = await this.userModel.findById(id).lean();
    if (!user) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }
    return user;
  }

  async updateUserProfile(adminId: string, targetId: string, dto: AdminUpdateUserDto): Promise<any> {
    const target = await this.requireUser(targetId);

    const userPart = pick(dto, USER_FIELDS);
    const mentorOnlyPart = pick(dto, MENTOR_ONLY_FIELDS);
    const studentOnlyPart = pick(dto, STUDENT_ONLY_FIELDS);
    const sharedPart = pick(dto, SHARED_PROFILE_FIELDS);

    const hasProfilePart =
      Object.keys(mentorOnlyPart).length > 0 ||
      Object.keys(studentOnlyPart).length > 0 ||
      Object.keys(sharedPart).length > 0;

    if (hasProfilePart && target.role !== Role.STUDENT && target.role !== Role.MENTOR) {
      throw new BadRequestException(
        `This account's role is ${target.role} — it has no student or mentor profile to edit.`,
      );
    }
    if (target.role === Role.STUDENT && Object.keys(mentorOnlyPart).length > 0) {
      throw new BadRequestException(
        'This account is a STUDENT — mentor profile fields do not apply to it.',
      );
    }
    if (target.role === Role.MENTOR && Object.keys(studentOnlyPart).length > 0) {
      throw new BadRequestException(
        'This account is a MENTOR — student profile fields do not apply to it.',
      );
    }
    if (Object.keys(userPart).length === 0 && !hasProfilePart) {
      throw new BadRequestException('No editable fields were provided.');
    }

    if (Object.keys(userPart).length > 0) {
      await usersService.update(targetId, userPart as any);
    }
    if (target.role === Role.MENTOR && hasProfilePart) {
      await mentorsService.updateProfile(targetId, { ...mentorOnlyPart, ...sharedPart } as any);
    }
    if (target.role === Role.STUDENT) {
      const profilePart = pick(dto, STUDENT_PROFILE_FIELDS);
      const careerPart = pick(dto, STUDENT_CAREER_FIELDS);
      if (Object.keys(profilePart).length > 0) {
        await studentsService.updateProfile(targetId, profilePart as any);
      }
      if (Object.keys(careerPart).length > 0) {
        await studentsService.updateCareer(targetId, careerPart as any);
      }
    }

    await auditService.log(adminId, 'ADMIN_UPDATE_USER', 'User', targetId, {
      fields: Object.keys(dto),
    });

    return this.getUserDetail(targetId);
  }

  async changeRole(adminId: string, targetId: string, newRole: Role): Promise<any> {
    if (String(targetId) === String(adminId)) {
      throw new BadRequestException(
        'You cannot change your own role. Ask another administrator to do it.',
      );
    }
    if (newRole === Role.PENDING) {
      throw new BadRequestException(
        'PENDING is not an assignable role — it means "no role chosen yet".',
      );
    }

    const target = await this.requireUser(targetId);
    if (target.role === newRole) {
      return this.getUserDetail(targetId);
    }

    // Ensure the target role's profile exists BEFORE the role flips,
    // through the profile service's own create-if-missing path (an
    // existing profile is left exactly as it is).
    if (newRole === Role.STUDENT) {
      await studentsService.updateProfile(targetId, {} as any);
    } else if (newRole === Role.MENTOR) {
      await mentorsService.updateProfile(targetId, {} as any);
    }

    const $set: Record<string, any> = { role: newRole };
    if (
      target.role === Role.PENDING &&
      (newRole === Role.ALUMNI_OFFICER || newRole === Role.PLACEMENT_OFFICER || newRole === Role.ADMIN)
    ) {
      $set.onboardingStatus = 'APPROVED';
    }

    await this.userModel.findByIdAndUpdate(targetId, { $set }, { new: true }).lean();

    await auditService.log(adminId, 'ADMIN_CHANGE_ROLE', 'User', targetId, {
      from: target.role,
      to: newRole,
    });

    return this.getUserDetail(targetId);
  }

  async banUser(adminId: string, targetId: string, reason?: string): Promise<any> {
    if (String(targetId) === String(adminId)) {
      throw new BadRequestException('You cannot ban your own account.');
    }
    const target = await this.requireUser(targetId);
    if (target.banned) {
      return this.getUserDetail(targetId);
    }

    await this.userModel
      .findByIdAndUpdate(
        targetId,
        {
          $set: {
            banned: true,
            banReason: reason || null,
            bannedAt: new Date(),
            bannedBy: adminId,
          },
        },
        { new: true },
      )
      .lean();

    await auditService.log(adminId, 'ADMIN_BAN_USER', 'User', targetId, {
      reason: reason || null,
    });

    return this.getUserDetail(targetId);
  }

  async unbanUser(adminId: string, targetId: string): Promise<any> {
    const target = await this.requireUser(targetId);
    if (!target.banned) {
      return this.getUserDetail(targetId);
    }

    await this.userModel
      .findByIdAndUpdate(
        targetId,
        {
          $set: { banned: false },
          $unset: { banReason: '', bannedAt: '', bannedBy: '' },
        },
        { new: true },
      )
      .lean();

    await auditService.log(adminId, 'ADMIN_UNBAN_USER', 'User', targetId, {});

    return this.getUserDetail(targetId);
  }

  async deleteUser(adminId: string, targetId: string): Promise<any> {
    if (String(targetId) === String(adminId)) {
      throw new BadRequestException('You cannot delete your own account.');
    }
    const target = await this.requireUser(targetId);

    // Audit BEFORE the cascade: the trail (with an identity snapshot)
    // must survive the account it describes.
    await auditService.log(adminId, 'ADMIN_DELETE_USER', 'User', targetId, {
      email: target.email,
      role: target.role,
      name: `${target.firstName ?? ''} ${target.lastName ?? ''}`.trim(),
    });

    const mentorProfile = await this.mentorProfileModel.findOne({ userId: targetId }).lean();
    if (mentorProfile) {
      await this.verificationModel.deleteMany({ mentorProfileId: mentorProfile._id });
      await this.availabilityModel.deleteMany({ mentorProfileId: mentorProfile._id });
      await this.mentorLeaveModel.deleteMany({ mentorProfileId: mentorProfile._id });
      await this.mentorProfileModel.deleteOne({ _id: mentorProfile._id });
    }

    const studentProfile = await this.studentProfileModel.findOne({ userId: targetId }).lean();
    if (studentProfile) {
      await this.studentProfileModel.deleteOne({ _id: studentProfile._id });
    }

    // The account's own private data.
    await this.roadmapModel.deleteMany({ studentUserId: targetId });
    await this.calendarNoteModel.deleteMany({ userId: targetId });
    await this.notificationModel.deleteMany({ userId: targetId });
    await this.calendarIntegrationModel.deleteMany({ userId: targetId });

    await this.userModel.deleteOne({ _id: targetId });

    return { success: true, deletedUserId: targetId };
  }
}

export const adminUsersService = new AdminUsersService();
