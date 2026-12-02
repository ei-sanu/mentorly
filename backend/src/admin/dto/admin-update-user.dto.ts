import { IsString, IsInt, IsOptional, IsArray, IsBoolean } from 'class-validator';

/**
 * (2026-12-01, admin user management) The ONLY fields an admin may
 * edit on another user's account through PATCH /admin/users/:id.
 *
 * The field set is exactly the union of the existing self-service
 * whitelists — the same fields the chatbot profile actions use:
 *   · User:            UpdateUserDto          → firstName, lastName
 *   · Mentor profile:  UpdateMentorProfileDto → graduationYear,
 *     programme, currentCompany, currentDesignation,
 *     yearsOfExperience, industry, expertise, mentoringAreas, bio,
 *     careerSummary, maxCapacity, acceptingMentees, profileVisibility
 *   · Student profile: UpdateStudentProfileDto → programme, school,
 *     yearOfStudy, graduationYear, interests, mentoringNeeds,
 *     preferredFrequency, profileVisibility
 *   · Student career:  UpdateStudentCareerDto  → careerGoals,
 *     targetRole, targetIndustry, currentSkills
 *
 * (Fields shared by the mentor and student DTOs — programme,
 * graduationYear, profileVisibility — appear once; the service
 * applies them to whichever profile the target account actually has.)
 *
 * validateBody runs with forbidNonWhitelisted semantics, so anything
 * else in the body — role, email, status, banned, clerkUserId — is
 * rejected with a 400 before the service is ever called. Role changes
 * and bans have their own dedicated endpoints and DTOs.
 */
export class AdminUpdateUserDto {
  // ── User (UpdateUserDto) ──────────────────────────────
  @IsString()
  @IsOptional()
  firstName?: string;

  @IsString()
  @IsOptional()
  lastName?: string;

  // ── Mentor profile (UpdateMentorProfileDto) ───────────
  @IsInt()
  @IsOptional()
  graduationYear?: number;

  @IsString()
  @IsOptional()
  programme?: string;

  @IsString()
  @IsOptional()
  currentCompany?: string;

  @IsString()
  @IsOptional()
  currentDesignation?: string;

  @IsInt()
  @IsOptional()
  yearsOfExperience?: number;

  @IsString()
  @IsOptional()
  industry?: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  expertise?: string[];

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  mentoringAreas?: string[];

  @IsString()
  @IsOptional()
  bio?: string;

  @IsString()
  @IsOptional()
  careerSummary?: string;

  @IsInt()
  @IsOptional()
  maxCapacity?: number;

  @IsBoolean()
  @IsOptional()
  acceptingMentees?: boolean;

  @IsBoolean()
  @IsOptional()
  profileVisibility?: boolean;

  // ── Student profile (UpdateStudentProfileDto) ─────────
  @IsString()
  @IsOptional()
  school?: string;

  @IsInt()
  @IsOptional()
  yearOfStudy?: number;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  interests?: string[];

  @IsString()
  @IsOptional()
  mentoringNeeds?: string;

  @IsString()
  @IsOptional()
  preferredFrequency?: string;

  // ── Student career (UpdateStudentCareerDto) ───────────
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  careerGoals?: string[];

  @IsString()
  @IsOptional()
  targetRole?: string;

  @IsString()
  @IsOptional()
  targetIndustry?: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  currentSkills?: string[];
}
