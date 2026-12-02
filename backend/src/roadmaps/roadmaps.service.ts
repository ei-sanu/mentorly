import { Types } from 'mongoose';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '../common/errors';
import {
  MentorshipModel,
  SkillRoadmapModel,
  StudentProfileModel,
} from '../database/models';
import { MentorshipStatus } from '../database/schemas/mentorship.schema';
import { ollamaService } from '../matching/ollama.service';
import { goalsService } from '../goals/goals.service';

/**
 * Skill roadmaps (Programme Slice 7, 2026-11-30): a student's
 * personal, ordered list of skill milestones, proposed by Mentorly
 * AI from the student's REAL onboarding/career record — current
 * skills, target role, target industry, career goals — and stored
 * with a snapshot of exactly those inputs (`basedOn`).
 *
 * Rules:
 *  - generation runs through the existing ollamaService; when the
 *    engine is unavailable or its reply fails validation, the
 *    method throws an honest error and NOTHING is stored (an
 *    existing roadmap is left untouched — a failed regeneration
 *    never destroys the student's current roadmap);
 *  - one roadmap per student; a successful regeneration REPLACES
 *    it wholesale (old items and their done state are gone — no
 *    fake history);
 *  - done/not-done is the student's own state, on their own
 *    roadmap only — every method resolves the roadmap from the
 *    caller's own student profile;
 *  - an item converts into a REAL goal through goalsService under
 *    a mentorship the student picks; the mentorship must be the
 *    student's own and ACTIVE, and an item converts at most once
 *    (its goalId is recorded). With no mentorship, conversion is
 *    honestly unavailable;
 *  - a MENTOR may READ the roadmap of a student they have an
 *    ACTIVE mentorship with — read-only, enforced here.
 */

const ENGINE_DOWN_MESSAGE =
  'Mentorly AI is unavailable right now, so no roadmap was generated or saved. Please try again once the AI engine is running.';

const MAX_ROADMAP_ITEMS = 12;
const MIN_ROADMAP_ITEMS = 3;

function truncateText(text: string, max: number): string {
  const clean = String(text || '').trim();
  return clean.length > max ? clean.slice(0, max) : clean;
}

/** The exact record a roadmap prompt may be built from. */
export interface RoadmapInputs {
  currentSkills: string[];
  targetRole: string;
  targetIndustry: string;
  careerGoals: string[];
}

/** The roadmap prompt, assembled ONLY from RoadmapInputs. Exported for the mocked suite's grounding assertions. */
export function buildRoadmapPrompt(inputs: RoadmapInputs): string {
  return [
    `Target role: ${inputs.targetRole || 'Not provided'}`,
    `Target industry: ${inputs.targetIndustry || 'Not provided'}`,
    `Current skills: ${inputs.currentSkills.join(', ') || 'None recorded'}`,
    `Career goals: ${inputs.careerGoals.join('; ') || 'None recorded'}`,
    '',
    'Propose an ordered skill roadmap for this student as JSON only: {"items": [{"title": "...", "why": "..."}]}. ' +
      'Each item is ONE skill milestone on the path from the current skills to the target role: title names the skill or milestone (at most 10 words), why is one short sentence tying it to the target role or a stated career goal. ' +
      `Between ${MIN_ROADMAP_ITEMS} and ${MAX_ROADMAP_ITEMS} items, ordered from first to last. ` +
      'Base every item ONLY on the facts above — do not invent employers, certifications the student holds, or experience they have not stated. No markdown.',
  ].join('\n');
}

/** Strictly validate one roadmap reply. Items without a usable title or reason are dropped, never repaired with invented text. */
export function parseRoadmapResponse(
  content: string,
): { ok: true; items: Array<{ title: string; why: string }> } | { ok: false; message: string } {
  let text = String(content || '').trim();
  const fence = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  if (fence) text = fence[1].trim();
  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, message: 'The AI reply was not valid JSON.' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, message: 'The AI reply was not a JSON object.' };
  }
  const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
  const items: Array<{ title: string; why: string }> = [];
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') continue;
    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    const why = typeof raw.why === 'string' ? raw.why.trim() : '';
    if (!title || !why) continue;
    items.push({ title: truncateText(title, 120), why: truncateText(why, 300) });
    if (items.length >= MAX_ROADMAP_ITEMS) break;
  }
  if (items.length < MIN_ROADMAP_ITEMS) {
    return { ok: false, message: 'The AI reply proposed too few usable milestones.' };
  }
  return { ok: true, items };
}

/** The models this service reads/writes — injectable for the mocked suites, the ChatbotService deps pattern. */
export interface RoadmapsModels {
  studentProfile: any;
  skillRoadmap: any;
  mentorship: any;
}

export const DEFAULT_ROADMAPS_MODELS: RoadmapsModels = {
  studentProfile: StudentProfileModel,
  skillRoadmap: SkillRoadmapModel,
  mentorship: MentorshipModel,
};

export class RoadmapsService {
  private readonly ollama: { chatJson(systemPrompt: string, userPrompt: string): Promise<any> };
  private readonly goals: {
    createGoal(mentorshipId: string, userId: string, dto: any): Promise<any>;
  };
  private readonly models: RoadmapsModels;

  constructor(deps?: {
    ollama?: { chatJson(systemPrompt: string, userPrompt: string): Promise<any> };
    goals?: { createGoal(mentorshipId: string, userId: string, dto: any): Promise<any> };
    models?: RoadmapsModels;
  }) {
    this.ollama = deps?.ollama || ollamaService;
    this.goals = deps?.goals || goalsService;
    this.models = deps?.models || DEFAULT_ROADMAPS_MODELS;
  }

  /** The caller's own student profile — the only door into a roadmap. */
  private async ownProfile(userId: string): Promise<any> {
    const profile = await this.models.studentProfile.findOne({ userId }).lean();
    if (!profile) {
      throw new NotFoundException('Student profile not found for this user.');
    }
    return profile;
  }

  private mapRoadmap(doc: any) {
    if (!doc) return null;
    return {
      id: doc._id?.toString(),
      studentUserId: doc.studentUserId,
      items: (Array.isArray(doc.items) ? doc.items : []).map((item: any) => ({
        itemId: item.itemId,
        title: item.title,
        why: item.why,
        order: item.order,
        done: !!item.done,
        goalId: item.goalId || null,
        mentorshipId: item.mentorshipId || null,
      })),
      basedOn: doc.basedOn,
      generatedAt: doc.generatedAt,
    };
  }

  /** The student's own roadmap, or null when none was generated. */
  async getMyRoadmap(userId: string): Promise<any> {
    const profile = await this.ownProfile(userId);
    const doc = await this.models.skillRoadmap.findOne({ studentProfileId: profile._id }).lean();
    return this.mapRoadmap(doc);
  }

  /**
   * Delete the student's own roadmap outright (Roadmap flow-map
   * slice, 2026-12-02) — the document and its done marks are
   * removed; a fresh one can be generated from the Roadmap page.
   * Scoped exactly like every other method here: the roadmap is
   * resolved from the caller's own student profile, so nobody can
   * delete anyone else's. With no roadmap stored this is an
   * honest 404, not a silent success — and getMyRoadmap (which
   * the chatbot's roadmap reads also use) returns null
   * afterwards, so every surface agrees the roadmap is gone.
   */
  async deleteMyRoadmap(userId: string): Promise<{ deleted: boolean }> {
    const profile = await this.ownProfile(userId);
    const doc = await this.models.skillRoadmap.findOne({ studentProfileId: profile._id }).lean();
    if (!doc) {
      throw new NotFoundException('You have no roadmap to delete.');
    }
    await this.models.skillRoadmap.deleteOne({ _id: doc._id });
    return { deleted: true };
  }

  /**
   * Generate (or regenerate) the caller's roadmap from their real
   * career record. Regenerating replaces the stored roadmap
   * wholesale — but only AFTER a reply has validated, so a failed
   * regeneration leaves the existing roadmap exactly as it was.
   */
  async generateMyRoadmap(userId: string): Promise<any> {
    const profile = await this.ownProfile(userId);
    const inputs: RoadmapInputs = {
      currentSkills: Array.isArray(profile.currentSkills) ? profile.currentSkills.map(String) : [],
      targetRole: String(profile.targetRole || ''),
      targetIndustry: String(profile.targetIndustry || ''),
      careerGoals: Array.isArray(profile.careerGoals) ? profile.careerGoals.map(String) : [],
    };
    if (!inputs.targetRole && inputs.currentSkills.length === 0 && inputs.careerGoals.length === 0) {
      throw new BadRequestException(
        'Your career profile is empty — add your skills and target role first, and Mentorly AI will build the roadmap from them.',
      );
    }
    const outcome = await this.ollama.chatJson(
      'You are Mentorly AI. You draft personal skill roadmaps for students on a mentorship platform. Reply with JSON only, no prose, no markdown fences.',
      buildRoadmapPrompt(inputs),
    );
    if (outcome.ok === false) {
      throw new BadRequestException(ENGINE_DOWN_MESSAGE);
    }
    const parsed = parseRoadmapResponse(outcome.content);
    if (parsed.ok === false) {
      throw new BadRequestException(ENGINE_DOWN_MESSAGE);
    }
    const items = parsed.items.map((item, i) => ({
      itemId: `rm-${i + 1}`,
      title: item.title,
      why: item.why,
      order: i + 1,
      done: false,
    }));
    const generatedAt = new Date();
    const existing = await this.models.skillRoadmap.findOne({ studentProfileId: profile._id }).lean();
    if (existing) {
      const updated = await this.models.skillRoadmap
        .findByIdAndUpdate(
          existing._id,
          { $set: { items, basedOn: inputs, generatedAt } },
          { new: true },
        )
        .lean();
      return this.mapRoadmap(updated);
    }
    const doc = new this.models.skillRoadmap({
      studentProfileId: profile._id,
      studentUserId: userId,
      items,
      basedOn: inputs,
      generatedAt,
    });
    await doc.save();
    return this.mapRoadmap(doc.toObject());
  }

  /** Mark one of the student's own items done / not done. */
  async setItemDone(userId: string, itemId: string, done: boolean): Promise<any> {
    const profile = await this.ownProfile(userId);
    const doc = await this.models.skillRoadmap.findOne({ studentProfileId: profile._id }).lean();
    if (!doc) {
      throw new NotFoundException('You have no roadmap yet — generate one first.');
    }
    const items = (Array.isArray(doc.items) ? doc.items : []).map((item: any) => ({ ...item }));
    const target = items.find((item: any) => item.itemId === itemId);
    if (!target) {
      throw new NotFoundException('That roadmap item was not found.');
    }
    target.done = done;
    const updated = await this.models.skillRoadmap
      .findByIdAndUpdate(doc._id, { $set: { items } }, { new: true })
      .lean();
    return this.mapRoadmap(updated);
  }

  /**
   * Convert one item into a REAL goal under a mentorship the
   * student picks. The mentorship must be the student's own and
   * ACTIVE; the goal is created through the real goalsService
   * (which re-checks participation) with the item's title, a
   * description built from the item's own title + why (its stored
   * text, nothing invented), and the target date the student
   * chose. The created goal's id is recorded on the item, so an
   * item converts at most once. A student with no mentorship gets
   * an honest refusal, not a silent no-op.
   */
  async convertItemToGoal(
    userId: string,
    itemId: string,
    dto: { mentorshipId: string; targetDate: string },
  ): Promise<any> {
    const mentorshipId = dto.mentorshipId;
    const targetDate = dto.targetDate;
    const profile = await this.ownProfile(userId);
    const doc = await this.models.skillRoadmap.findOne({ studentProfileId: profile._id }).lean();
    if (!doc) {
      throw new NotFoundException('You have no roadmap yet — generate one first.');
    }
    const items = (Array.isArray(doc.items) ? doc.items : []).map((item: any) => ({ ...item }));
    const target = items.find((item: any) => item.itemId === itemId);
    if (!target) {
      throw new NotFoundException('That roadmap item was not found.');
    }
    if (target.goalId) {
      throw new BadRequestException('This roadmap item is already a goal in one of your mentorships.');
    }
    const mentorship = await this.models.mentorship
      .findById(mentorshipId)
      .populate('studentProfileId')
      .populate('mentorProfileId')
      .lean();
    if (!mentorship) {
      throw new NotFoundException('Mentorship not found');
    }
    const ownerUserId = (mentorship.studentProfileId as any)?.userId?.toString();
    if (ownerUserId !== userId) {
      throw new ForbiddenException('Access denied. That mentorship is not yours.');
    }
    if (mentorship.status !== MentorshipStatus.ACTIVE) {
      throw new BadRequestException('Goals can only be added to an ACTIVE mentorship.');
    }
    const goal = await this.goals.createGoal(mentorshipId, userId, {
      title: target.title,
      description: `From my skill roadmap: ${target.title} — ${target.why}`,
      targetDate,
    });
    target.goalId = String(goal.id);
    target.mentorshipId = mentorshipId;
    const updated = await this.models.skillRoadmap
      .findByIdAndUpdate(doc._id, { $set: { items } }, { new: true })
      .lean();
    return { roadmap: this.mapRoadmap(updated), goal };
  }

  /**
   * The mentorship's student's roadmap, for the mentorship's
   * MENTOR to read (read-only). The mentorship must be ACTIVE and
   * the caller must be its mentor; the student reading their own
   * roadmap goes through getMyRoadmap instead. Returns null when
   * the student has no roadmap yet — an honest empty, not an error.
   */
  async getRoadmapForMentorship(mentorshipId: string, userId: string): Promise<any> {
    const mentorship = await this.models.mentorship
      .findById(mentorshipId)
      .populate('studentProfileId')
      .populate('mentorProfileId')
      .lean();
    if (!mentorship) {
      throw new NotFoundException('Mentorship not found');
    }
    const mentorUserId = (mentorship.mentorProfileId as any)?.userId?.toString();
    if (mentorUserId !== userId) {
      throw new ForbiddenException('Only the mentor of this mentorship can view the student roadmap here.');
    }
    if (mentorship.status !== MentorshipStatus.ACTIVE) {
      throw new BadRequestException('This mentorship is not active.');
    }
    const studentProfileId = (mentorship.studentProfileId as any)?._id;
    const doc = await this.models.skillRoadmap.findOne({ studentProfileId }).lean();
    return this.mapRoadmap(doc);
  }
}

export const roadmapsService = new RoadmapsService();
