import { Router } from 'express';
import { asyncHandler } from '../common/async-handler';
import { BadRequestException } from '../common/errors';
import { requireAuth } from '../auth/require-auth';
import { requireRoles } from '../auth/require-roles';
import { Role } from '../database/schemas/user.schema';
import {
  UserModel,
  MentorProfileModel,
  StudentProfileModel,
  AlumniVerificationModel,
  SystemConfigModel,
} from '../database/models';
import { auditService } from '../audit/audit.service';
import { adminUsersService } from './admin-users.service';
import { AdminUpdateUserDto } from './dto/admin-update-user.dto';
import { ChangeRoleDto } from './dto/change-role.dto';
import { BanUserDto } from './dto/ban-user.dto';
import { validateBody } from '../middleware/validate';
import { analyticsService } from '../analytics/analytics.service';
import type { MatchingWeights } from '../matching/matching.service';
import { ollamaService } from '../matching/ollama.service';
import { chatbotService } from '../chatbot/chatbot.service';

const userModel = UserModel;
const mentorProfileModel = MentorProfileModel;
const studentProfileModel = StudentProfileModel;
const verificationModel = AlumniVerificationModel;
const configModel = SystemConfigModel;
const audit = auditService;
const analytics = analyticsService;

export const adminRouter = Router();


adminRouter.get(
  '/admin/dashboard',
  requireAuth,

  requireRoles(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const stats = await analytics.getAdminDashboardMetrics();
    res.json({ success: true, data: stats });
  }),
);

// ── Admin user management (2026-12-01) ─────────────────────
// List (search / role / onboarding-status / banned filters,
// paginated), detail, profile edit (whitelist DTO), role change,
// ban / unban, and hard delete — all ADMIN-only, all writes through
// adminUsersService and audit-logged there. See
// admin-users.service.ts for the rules (role-change consistency,
// delete cascade, self-guards).
adminRouter.get(
  '/admin/users',
  requireAuth,

  requireRoles(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const data = await adminUsersService.listUsers(req.query as any);
    res.json({ success: true, data });
  }),
);

adminRouter.get(
  '/admin/users/:id',
  requireAuth,

  requireRoles(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const data = await adminUsersService.getUserDetail(req.params.id);
    res.json({ success: true, data });
  }),
);

adminRouter.patch(
  '/admin/users/:id',
  requireAuth,

  requireRoles(Role.ADMIN),
  validateBody(AdminUpdateUserDto),
  asyncHandler(async (req, res) => {
    const admin = (req as any).user;
    const data = await adminUsersService.updateUserProfile(admin.id, req.params.id, req.body);
    res.json({ success: true, data });
  }),
);

adminRouter.patch(
  '/admin/users/:id/role',
  requireAuth,

  requireRoles(Role.ADMIN),
  validateBody(ChangeRoleDto),
  asyncHandler(async (req, res) => {
    const admin = (req as any).user;
    const data = await adminUsersService.changeRole(admin.id, req.params.id, req.body.role);
    res.json({ success: true, data });
  }),
);

adminRouter.post(
  '/admin/users/:id/ban',
  requireAuth,

  requireRoles(Role.ADMIN),
  validateBody(BanUserDto),
  asyncHandler(async (req, res) => {
    const admin = (req as any).user;
    const data = await adminUsersService.banUser(admin.id, req.params.id, req.body?.reason);
    res.json({ success: true, data });
  }),
);

adminRouter.post(
  '/admin/users/:id/unban',
  requireAuth,

  requireRoles(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const admin = (req as any).user;
    const data = await adminUsersService.unbanUser(admin.id, req.params.id);
    res.json({ success: true, data });
  }),
);

adminRouter.delete(
  '/admin/users/:id',
  requireAuth,

  requireRoles(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const admin = (req as any).user;
    const data = await adminUsersService.deleteUser(admin.id, req.params.id);
    res.json({ success: true, data });
  }),
);

adminRouter.get(
  '/admin/mentors',
  requireAuth,

  requireRoles(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const mentors = await mentorProfileModel
      .find()
      .populate('userId')
      .sort({ createdAt: -1 })
      .lean();

    res.json({
      success: true,
      data: mentors.map((m: any) => ({
        ...m,
        id: m._id.toString(),
        user: m.userId ? { ...m.userId, id: m.userId._id?.toString() } : null,
      })),
    });
  }),
);

adminRouter.get(
  '/admin/students',
  requireAuth,

  requireRoles(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const students = await studentProfileModel
      .find()
      .populate('userId')
      .sort({ createdAt: -1 })
      .lean();

    res.json({
      success: true,
      data: students.map((s: any) => ({
        ...s,
        id: s._id.toString(),
        user: s.userId ? { ...s.userId, id: s.userId._id?.toString() } : null,
      })),
    });
  }),
);

adminRouter.get(
  '/admin/verification',
  requireAuth,

  requireRoles(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const verifications = await verificationModel
      .find()
      .populate({
        path: 'mentorProfileId',
        populate: { path: 'userId' },
      })
      .sort({ createdAt: -1 })
      .lean();

    res.json({
      success: true,
      data: verifications.map((v: any) => ({
        ...v,
        id: v._id.toString(),
        mentorProfile: v.mentorProfileId
          ? {
              ...v.mentorProfileId,
              id: v.mentorProfileId._id?.toString(),
              user: v.mentorProfileId.userId
                ? {
                    ...v.mentorProfileId.userId,
                    id: v.mentorProfileId.userId._id?.toString(),
                  }
                : null,
            }
          : null,
      })),
    });
  }),
);

adminRouter.get(
  '/admin/analytics',
  requireAuth,

  requireRoles(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const stats = await analytics.getAdminDashboardMetrics();
    res.json({ success: true, data: stats });
  }),
);

adminRouter.get(
  '/admin/matching/config',
  requireAuth,

  requireRoles(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const config = await configModel.findOne({ key: 'MATCHING_WEIGHTS' }).lean();

    if (config) {
      res.json({ success: true, data: config.value });
      return;
    }

    res.json({
      success: true,
      data: {
        semanticSimilarity: 35,
        careerGoal: 20,
        expertise: 15,
        industry: 10,
        targetRole: 10,
        availability: 10,
      },
    });
  }),
);

// LLM ranking status (Phase 3, 2026-11-19): model name, whether LLM
// ranking is enabled, and whether the Ollama server is reachable.
// Admin-only, like every other route in this router.
adminRouter.get(
  '/admin/matching/llm-status',
  requireAuth,

  requireRoles(Role.ADMIN),
  asyncHandler(async (_req, res) => {
    const config = ollamaService.getConfig();
    const reachable = await ollamaService.checkHealth();
    res.json({
      success: true,
      data: {
        model: config.model,
        baseUrl: config.baseUrl,
        enabled: config.enabled,
        reachable,
        timeoutMs: config.timeoutMs,
      },
    });
  }),
);

adminRouter.patch(
  '/admin/matching/config',
  requireAuth,

  requireRoles(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const admin = (req as any).user;
    const dto = req.body as MatchingWeights;
    const sum =
      (dto.semanticSimilarity || 0) +
      (dto.careerGoal || 0) +
      (dto.expertise || 0) +
      (dto.industry || 0) +
      (dto.targetRole || 0) +
      (dto.availability || 0);

    if (sum !== 100) {
      throw new BadRequestException(`Matching configuration weights must total exactly 100. Current total: ${sum}`);
    }

    const config = await configModel.findOneAndUpdate(
      { key: 'MATCHING_WEIGHTS' },
      { $set: { value: dto } },
      { upsert: true, new: true },
    ).lean();

    await audit.log(
      admin.id,
      'UPDATE_MATCHING_CONFIG',
      'SystemConfig',
      'MATCHING_WEIGHTS',
      dto,
    );

    res.json({ success: true, data: config.value });
  }),
);

// Mentorly AI typing speed (2026-12-02, Siri spotlight slice): how
// fast AI answers type out — word by word — in the chat widget and
// the Cmd+K spotlight, in words per minute. Admin-only, like every
// route in this router. The value is validated and persisted by
// the chatbot service in SystemConfig (AI_TYPING_SPEED_WPM, the
// MATCHING_WEIGHTS pattern above) and rides on GET /chatbot/status,
// so a change takes effect on the next status read — no restart.
adminRouter.patch(
  '/admin/chatbot/typing-speed',
  requireAuth,

  requireRoles(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const admin = (req as any).user;
    const typingSpeedWpm = await chatbotService.updateTypingSpeedWpm(
      (req.body as any)?.typingSpeedWpm,
    );

    await audit.log(
      admin.id,
      'UPDATE_AI_TYPING_SPEED',
      'SystemConfig',
      'AI_TYPING_SPEED_WPM',
      { typingSpeedWpm },
    );

    res.json({ success: true, data: { typingSpeedWpm } });
  }),
);

adminRouter.get(
  '/admin/user-growth',
  requireAuth,

  requireRoles(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const days = req.query.days as string | undefined;
    const period = days ? parseInt(days, 10) : 30;
    const growth = await analytics.getUserGrowth(period);
    res.json({ success: true, data: growth });
  }),
);

adminRouter.get(
  '/admin/verification-overview',
  requireAuth,

  requireRoles(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const overview = await analytics.getVerificationOverview();
    res.json({ success: true, data: overview });
  }),
);

adminRouter.get(
  '/admin/mentorship-overview',
  requireAuth,

  requireRoles(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const overview = await analytics.getMentorshipOverview();
    res.json({ success: true, data: overview });
  }),
);

adminRouter.get(
  '/admin/mentor-utilization',
  requireAuth,

  requireRoles(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const utilization = await analytics.getMentorUtilization();
    res.json({ success: true, data: utilization });
  }),
);

adminRouter.get(
  '/admin/matching-overview',
  requireAuth,

  requireRoles(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const overview = await analytics.getMatchingOverview();
    res.json({ success: true, data: overview });
  }),
);

adminRouter.get(
  '/admin/top-skills',
  requireAuth,

  requireRoles(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const skills = await analytics.getTopSkills();
    res.json({ success: true, data: skills });
  }),
);

adminRouter.get(
  '/admin/top-industries',
  requireAuth,

  requireRoles(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const industries = await analytics.getTopIndustries();
    res.json({ success: true, data: industries });
  }),
);

adminRouter.get(
  '/admin/audit-logs',
  requireAuth,

  requireRoles(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const limit = req.query.limit as string | undefined;
    const size = limit ? parseInt(limit, 10) : 50;
    const logs = await audit.findAll(size);
    res.json({ success: true, data: logs });
  }),
);
