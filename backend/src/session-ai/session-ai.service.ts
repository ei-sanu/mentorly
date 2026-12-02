import { Types } from 'mongoose';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '../common/errors';
import {
  FeedbackModel,
  GoalModel,
  MentorshipModel,
  SessionBriefModel,
  SessionModel,
  SessionScorecardModel,
  SessionWrapUpModel,
  StudentProfileModel,
} from '../database/models';
import { ollamaService } from '../matching/ollama.service';
import { goalsService } from '../goals/goals.service';
import { SaveWrapUpDto } from './dto/save-wrapup.dto';
import { UpsertScorecardDto } from './dto/upsert-scorecard.dto';

/**
 * Session AI (Programme Slice 7, 2026-11-30): Mentorly AI session
 * briefs, post-session wrap-ups that can become goals, and
 * mock-interview scorecards.
 *
 * The platform rules this module lives by (the same ones every AI
 * feature here follows):
 *  - ALL generation runs through the existing ollamaService (the
 *    local model). User-facing naming is "Mentorly AI" only.
 *  - Prompts are grounded ONLY in the records named in each
 *    builder below — the mentorship's own profiles, goals,
 *    sessions and feedback for a brief; the wrap-up text a
 *    participant wrote for the organise step. Nothing else is
 *    read, and no fact about a person is invented: the model only
 *    ever organises or summarises what it is given.
 *  - When the engine is unavailable (or its reply fails
 *    validation), the method throws an honest error and NOTHING
 *    is stored — there is no fallback text and no fake artefact.
 *  - Generated text is stored as generated, with a generatedAt
 *    timestamp, and is always regenerable (regenerating replaces).
 *  - Participation is enforced HERE, in the service, exactly like
 *    sessionsService / goalsService: the caller must be the
 *    mentorship's student or mentor, resolved from the populated
 *    profiles — never from a body field.
 */

const ENGINE_DOWN_MESSAGE =
  'Mentorly AI is unavailable right now, so nothing was generated or saved. Please try again once the AI engine is running.';

const MAX_BRIEF_SECTION = 4000;
const MAX_SUMMARY = 2000;
const MAX_PROPOSED_ITEMS = 10;

function truncateText(text: string, max: number): string {
  const clean = String(text || '').trim();
  return clean.length > max ? clean.slice(0, max) : clean;
}

/** The session + mentorship + both profiles, participant-checked. */
export interface SessionAiContext {
  session: any;
  mentorship: any;
  mentorshipId: string;
  studentProfile: any;
  mentorProfile: any;
  studentUserId: string;
  mentorUserId: string;
  isStudent: boolean;
  isMentor: boolean;
}

/** The exact record set a brief prompt may be built from. */
export interface BriefInputs {
  sessionTitle: string;
  sessionStartTime: any;
  studentTargetRole: string;
  studentTargetIndustry: string;
  studentCurrentSkills: string[];
  studentCareerGoals: string[];
  mentorExpertise: string[];
  mentorMentoringAreas: string[];
  mentorIndustry: string;
  activeGoals: Array<{ title: string; status: string; progress: number }>;
  pastSessionCount: number;
  pastSessionTopics: string[];
  latestFeedbackTexts: string[];
}

/**
 * The brief prompt, assembled ONLY from BriefInputs. Exported so
 * the mocked suite can assert the grounding exactly (what was read
 * is what is in the prompt — nothing more).
 */
export function buildBriefPrompt(inputs: BriefInputs): string {
  const lines: string[] = [];
  lines.push(`Session: "${inputs.sessionTitle}"`);
  lines.push('');
  lines.push('STUDENT');
  lines.push(`Target role: ${inputs.studentTargetRole || 'Not provided'}`);
  lines.push(`Target industry: ${inputs.studentTargetIndustry || 'Not provided'}`);
  lines.push(`Current skills: ${inputs.studentCurrentSkills.join(', ') || 'None recorded'}`);
  lines.push(`Career goals: ${inputs.studentCareerGoals.join('; ') || 'None recorded'}`);
  lines.push('');
  lines.push('MENTOR');
  lines.push(`Expertise: ${inputs.mentorExpertise.join(', ') || 'None recorded'}`);
  lines.push(`Mentoring areas: ${inputs.mentorMentoringAreas.join(', ') || 'None recorded'}`);
  lines.push(`Industry: ${inputs.mentorIndustry || 'Not provided'}`);
  lines.push('');
  lines.push('ACTIVE GOALS IN THIS MENTORSHIP');
  if (inputs.activeGoals.length === 0) {
    lines.push('None yet.');
  } else {
    for (const g of inputs.activeGoals) {
      lines.push(`- ${g.title} (${g.status}, ${g.progress}% done)`);
    }
  }
  lines.push('');
  lines.push(
    `PAST SESSIONS IN THIS MENTORSHIP: ${inputs.pastSessionCount}` +
      (inputs.pastSessionTopics.length
        ? ` — topics: ${inputs.pastSessionTopics.join('; ')}`
        : ''),
  );
  lines.push('');
  lines.push('LATEST FEEDBACK IN THIS MENTORSHIP');
  if (inputs.latestFeedbackTexts.length === 0) {
    lines.push('No feedback has been given yet.');
  } else {
    for (const t of inputs.latestFeedbackTexts) lines.push(`- ${t}`);
  }
  lines.push('');
  lines.push(
    'Write the brief as JSON only: {"mentorBrief": "...", "studentBrief": "..."}. ' +
      'mentorBrief speaks to the mentor: what to know about the student before this session — their target role and industry, current skills, the active goals and progress, what past sessions covered, and any feedback themes. ' +
      'studentBrief speaks to the student: the mentor\'s expertise areas, the same goals, and what past sessions covered. ' +
      'Use ONLY the facts above. Do not invent names, dates, companies, or achievements. Each brief: 120–220 words, plain prose, no markdown.',
  );
  return lines.join('\n');
}

/** Strictly validate one brief reply. Extra fields ignored; anything malformed is rejected wholesale. */
export function parseBriefResponse(
  content: string,
): { ok: true; mentorBrief: string; studentBrief: string } | { ok: false; message: string } {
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
  const mentorBrief = typeof parsed.mentorBrief === 'string' ? parsed.mentorBrief.trim() : '';
  const studentBrief = typeof parsed.studentBrief === 'string' ? parsed.studentBrief.trim() : '';
  if (!mentorBrief || !studentBrief) {
    return { ok: false, message: 'The AI reply was missing a brief section.' };
  }
  return {
    ok: true,
    mentorBrief: truncateText(mentorBrief, MAX_BRIEF_SECTION),
    studentBrief: truncateText(studentBrief, MAX_BRIEF_SECTION),
  };
}

/** The wrap-up organise prompt — built ONLY from the written wrap-up text. */
export function buildWrapUpPrompt(sessionTitle: string, covered: string, actionItems: string): string {
  return [
    `Session: "${sessionTitle}"`,
    '',
    'WHAT WAS COVERED (written by a participant after the session):',
    covered,
    '',
    'ACTION ITEMS (written by a participant, as free text):',
    actionItems,
    '',
    'Organise this into JSON only: {"summary": "...", "actionItems": [{"title": "...", "description": "..."}]}. ' +
      'summary: a short prose summary of what was covered, using ONLY the text above — do not add facts, names, or outcomes that are not written there. ' +
      'actionItems: one entry per distinct action item in the text; title is a short imperative (at most 12 words), description is one sentence drawn from the text. ' +
      'At most 10 items. No markdown.',
  ].join('\n');
}

/** Strictly validate one organise reply. Items without a usable title are dropped, never repaired with invented text. */
export function parseWrapUpResponse(
  content: string,
): { ok: true; summary: string; items: Array<{ title: string; description: string }> } | { ok: false; message: string } {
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
  const summary = typeof parsed.summary === 'string' ? parsed.summary.trim() : '';
  if (!summary) return { ok: false, message: 'The AI reply was missing the summary.' };
  const rawItems = Array.isArray(parsed.actionItems) ? parsed.actionItems : [];
  const items: Array<{ title: string; description: string }> = [];
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') continue;
    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    if (!title) continue;
    const description = typeof raw.description === 'string' ? raw.description.trim() : '';
    items.push({
      title: truncateText(title, 200),
      // The goals DTO requires a description; an item whose
      // description came back empty carries its title as the
      // description — a restatement, not an invented fact.
      description: truncateText(description || title, 500),
    });
    if (items.length >= MAX_PROPOSED_ITEMS) break;
  }
  if (items.length === 0) {
    return { ok: false, message: 'The AI reply proposed no action items.' };
  }
  return { ok: true, summary: truncateText(summary, MAX_SUMMARY), items };
}

/** The models this service reads/writes — injectable for the mocked suites, the ChatbotService deps pattern. */
export interface SessionAiModels {
  session: any;
  mentorship: any;
  sessionBrief: any;
  sessionWrapUp: any;
  sessionScorecard: any;
  goal: any;
  feedback: any;
  studentProfile: any;
}

export const DEFAULT_SESSION_AI_MODELS: SessionAiModels = {
  session: SessionModel,
  mentorship: MentorshipModel,
  sessionBrief: SessionBriefModel,
  sessionWrapUp: SessionWrapUpModel,
  sessionScorecard: SessionScorecardModel,
  goal: GoalModel,
  feedback: FeedbackModel,
  studentProfile: StudentProfileModel,
};

export class SessionAiService {
  private readonly ollama: { chatJson(systemPrompt: string, userPrompt: string): Promise<any> };
  private readonly goals: {
    createGoal(mentorshipId: string, userId: string, dto: any): Promise<any>;
  };
  private readonly models: SessionAiModels;

  constructor(deps?: {
    ollama?: { chatJson(systemPrompt: string, userPrompt: string): Promise<any> };
    goals?: { createGoal(mentorshipId: string, userId: string, dto: any): Promise<any> };
    models?: SessionAiModels;
  }) {
    this.ollama = deps?.ollama || ollamaService;
    this.goals = deps?.goals || goalsService;
    this.models = deps?.models || DEFAULT_SESSION_AI_MODELS;
  }

  /**
   * Load the session and its mentorship (profiles populated) and
   * prove the caller participates. Mirrors the sessions/goals
   * services' own guard: anyone else gets a 403, and a missing
   * session a 404 — a stranger learns nothing, not even that the
   * session exists beyond the 404/403 split the platform already
   * uses everywhere else.
   */
  async loadSessionContext(sessionId: string, userId: string): Promise<SessionAiContext> {
    const session = await this.models.session.findById(sessionId).lean();
    if (!session) {
      throw new NotFoundException('Session not found');
    }
    const mentorship = await this.models.mentorship
      .findById(session.mentorshipId)
      .populate('studentProfileId')
      .populate('mentorProfileId')
      .lean();
    if (!mentorship) {
      throw new NotFoundException('Mentorship not found');
    }
    const studentProfile: any = mentorship.studentProfileId;
    const mentorProfile: any = mentorship.mentorProfileId;
    const studentUserId = studentProfile?.userId?.toString();
    const mentorUserId = mentorProfile?.userId?.toString();
    const isStudent = !!studentUserId && studentUserId === userId;
    const isMentor = !!mentorUserId && mentorUserId === userId;
    if (!isStudent && !isMentor) {
      throw new ForbiddenException('Access denied. You do not participate in this mentorship.');
    }
    return {
      session,
      mentorship,
      mentorshipId: String(mentorship._id),
      studentProfile,
      mentorProfile,
      studentUserId,
      mentorUserId,
      isStudent,
      isMentor,
    };
  }

  private mapBrief(doc: any) {
    if (!doc) return null;
    return {
      id: doc._id?.toString(),
      sessionId: doc.sessionId?.toString(),
      mentorshipId: doc.mentorshipId?.toString(),
      mentorBrief: doc.mentorBrief,
      studentBrief: doc.studentBrief,
      generatedBy: doc.generatedBy,
      generatedAt: doc.generatedAt,
    };
  }

  /** The stored brief for a session, or null when none was generated. Participants only. */
  async getBrief(sessionId: string, userId: string): Promise<any> {
    await this.loadSessionContext(sessionId, userId);
    const doc = await this.models.sessionBrief.findOne({ sessionId: new Types.ObjectId(sessionId) }).lean();
    return this.mapBrief(doc);
  }

  /**
   * Assemble the brief inputs from the mentorship's REAL records —
   * and nothing else. Exported on the instance so the mocked suite
   * can assert exactly what was read for a generation.
   */
  async collectBriefInputs(ctx: SessionAiContext): Promise<BriefInputs> {
    const mentorshipObjectId = new Types.ObjectId(ctx.mentorshipId);
    const allSessions = await this.models.session
      .find({ mentorshipId: mentorshipObjectId })
      .sort({ startTime: 1 })
      .lean();
    const past = (allSessions || []).filter(
      (s: any) =>
        String(s._id) !== String(ctx.session._id) &&
        s.status !== 'CANCELLED' &&
        new Date(s.startTime).getTime() < new Date(ctx.session.startTime).getTime(),
    );
    const goals = await this.models.goal
      .find({ mentorshipId: mentorshipObjectId })
      .sort({ targetDate: 1 })
      .lean();
    const activeGoals = (goals || [])
      .filter((g: any) => g.status !== 'CANCELLED' && g.status !== 'COMPLETED')
      .map((g: any) => ({
        title: String(g.title || ''),
        status: String(g.status || ''),
        progress: typeof g.progress === 'number' ? g.progress : 0,
      }));
    const feedback = await this.models.feedback
      .find({ mentorshipId: mentorshipObjectId })
      .sort({ createdAt: -1 })
      .lean();
    const latestFeedbackTexts = (feedback || [])
      .slice(0, 3)
      .map((f: any) => truncateText(String(f.comments || f.learningOutcome || ''), 300))
      .filter(Boolean);
    return {
      sessionTitle: String(ctx.session.title || ''),
      sessionStartTime: ctx.session.startTime,
      studentTargetRole: String(ctx.studentProfile?.targetRole || ''),
      studentTargetIndustry: String(ctx.studentProfile?.targetIndustry || ''),
      studentCurrentSkills: Array.isArray(ctx.studentProfile?.currentSkills)
        ? ctx.studentProfile.currentSkills.map(String)
        : [],
      studentCareerGoals: Array.isArray(ctx.studentProfile?.careerGoals)
        ? ctx.studentProfile.careerGoals.map(String)
        : [],
      mentorExpertise: Array.isArray(ctx.mentorProfile?.expertise)
        ? ctx.mentorProfile.expertise.map(String)
        : [],
      mentorMentoringAreas: Array.isArray(ctx.mentorProfile?.mentoringAreas)
        ? ctx.mentorProfile.mentoringAreas.map(String)
        : [],
      mentorIndustry: String(ctx.mentorProfile?.industry || ''),
      activeGoals,
      pastSessionCount: past.length,
      pastSessionTopics: past.map((s: any) => String(s.title || '')).filter(Boolean),
      latestFeedbackTexts,
    };
  }

  /**
   * Generate (or regenerate) the brief for a session. One engine
   * call, both audience sections, stored as generated with the
   * timestamp. Engine down or invalid output → honest error,
   * nothing stored. Participants only.
   */
  async generateBrief(sessionId: string, userId: string): Promise<any> {
    const ctx = await this.loadSessionContext(sessionId, userId);
    if (ctx.session.status === 'CANCELLED') {
      throw new BadRequestException('A cancelled session has no brief.');
    }
    const inputs = await this.collectBriefInputs(ctx);
    const outcome = await this.ollama.chatJson(
      'You are Mentorly AI. You prepare short session briefs for a mentorship platform. Reply with JSON only, no prose, no markdown fences.',
      buildBriefPrompt(inputs),
    );
    if (outcome.ok === false) {
      throw new BadRequestException(ENGINE_DOWN_MESSAGE);
    }
    const parsed = parseBriefResponse(outcome.content);
    if (parsed.ok === false) {
      throw new BadRequestException(ENGINE_DOWN_MESSAGE);
    }
    const generatedAt = new Date();
    const existing = await this.models.sessionBrief
      .findOne({ sessionId: new Types.ObjectId(sessionId) })
      .lean();
    if (existing) {
      const updated = await this.models.sessionBrief
        .findByIdAndUpdate(
          existing._id,
          {
            $set: {
              mentorBrief: parsed.mentorBrief,
              studentBrief: parsed.studentBrief,
              generatedBy: userId,
              generatedAt,
            },
          },
          { new: true },
        )
        .lean();
      return this.mapBrief(updated);
    }
    const doc = new this.models.sessionBrief({
      sessionId: new Types.ObjectId(sessionId),
      mentorshipId: new Types.ObjectId(ctx.mentorshipId),
      mentorBrief: parsed.mentorBrief,
      studentBrief: parsed.studentBrief,
      generatedBy: userId,
      generatedAt,
    });
    await doc.save();
    return this.mapBrief(doc.toObject());
  }

  private mapWrapUp(doc: any) {
    if (!doc) return null;
    return {
      id: doc._id?.toString(),
      sessionId: doc.sessionId?.toString(),
      mentorshipId: doc.mentorshipId?.toString(),
      coveredText: doc.coveredText,
      actionItemsText: doc.actionItemsText,
      writtenBy: doc.writtenBy,
      summary: doc.summary || null,
      proposedItems: Array.isArray(doc.proposedItems) ? doc.proposedItems : [],
      summaryGeneratedAt: doc.summaryGeneratedAt || null,
      confirmedAt: doc.confirmedAt || null,
      confirmedBy: doc.confirmedBy || null,
      confirmedGoalIds: Array.isArray(doc.confirmedGoalIds) ? doc.confirmedGoalIds : [],
    };
  }

  /** The stored wrap-up for a session, or null. Participants only. */
  async getWrapUp(sessionId: string, userId: string): Promise<any> {
    await this.loadSessionContext(sessionId, userId);
    const doc = await this.models.sessionWrapUp.findOne({ sessionId: new Types.ObjectId(sessionId) }).lean();
    return this.mapWrapUp(doc);
  }

  /**
   * Save the wrap-up draft. Either participant may write it, but
   * only once the session has actually ended — a wrap-up written
   * before the session happened would be fiction. Saving a new
   * draft clears any earlier AI summary/proposals (they described
   * the old text) and any confirmation state tied to them.
   */
  async saveWrapUp(sessionId: string, userId: string, dto: SaveWrapUpDto): Promise<any> {
    const ctx = await this.loadSessionContext(sessionId, userId);
    if (ctx.session.status === 'CANCELLED') {
      throw new BadRequestException('A cancelled session has no wrap-up.');
    }
    if (new Date(ctx.session.endTime).getTime() > Date.now()) {
      throw new BadRequestException('The wrap-up opens once the session has ended.');
    }
    const coveredText = dto.coveredText.trim();
    const actionItemsText = dto.actionItemsText.trim();
    const existing = await this.models.sessionWrapUp
      .findOne({ sessionId: new Types.ObjectId(sessionId) })
      .lean();
    if (existing) {
      const updated = await this.models.sessionWrapUp
        .findByIdAndUpdate(
          existing._id,
          {
            $set: {
              coveredText,
              actionItemsText,
              writtenBy: userId,
              proposedItems: [],
              confirmedGoalIds: [],
            },
            $unset: { summary: '', summaryGeneratedAt: '', confirmedAt: '', confirmedBy: '' },
          },
          { new: true },
        )
        .lean();
      return this.mapWrapUp(updated);
    }
    const doc = new this.models.sessionWrapUp({
      sessionId: new Types.ObjectId(sessionId),
      mentorshipId: new Types.ObjectId(ctx.mentorshipId),
      coveredText,
      actionItemsText,
      writtenBy: userId,
      proposedItems: [],
      confirmedGoalIds: [],
    });
    await doc.save();
    return this.mapWrapUp(doc.toObject());
  }

  /**
   * Organise the written wrap-up into a stored summary + proposed
   * action items. No wrap-up text → no summary (an honest refusal,
   * never an invented one). Engine down → honest error, and the
   * previously stored state (draft, any earlier summary) is left
   * exactly as it was.
   */
  async organiseWrapUp(sessionId: string, userId: string): Promise<any> {
    const ctx = await this.loadSessionContext(sessionId, userId);
    const doc = await this.models.sessionWrapUp.findOne({ sessionId: new Types.ObjectId(sessionId) }).lean();
    if (!doc || !String(doc.coveredText || '').trim()) {
      throw new BadRequestException(
        'Add what was covered in the session first — Mentorly AI organises your wrap-up, it cannot write one from nothing.',
      );
    }
    const outcome = await this.ollama.chatJson(
      'You are Mentorly AI. You organise post-session wrap-ups for a mentorship platform. Reply with JSON only, no prose, no markdown fences.',
      buildWrapUpPrompt(String(ctx.session.title || ''), String(doc.coveredText), String(doc.actionItemsText || '')),
    );
    if (outcome.ok === false) {
      throw new BadRequestException(ENGINE_DOWN_MESSAGE);
    }
    const parsed = parseWrapUpResponse(outcome.content);
    if (parsed.ok === false) {
      throw new BadRequestException(ENGINE_DOWN_MESSAGE);
    }
    const updated = await this.models.sessionWrapUp
      .findByIdAndUpdate(
        doc._id,
        {
          $set: {
            summary: parsed.summary,
            proposedItems: parsed.items,
            summaryGeneratedAt: new Date(),
            confirmedGoalIds: [],
          },
          $unset: { confirmedAt: '', confirmedBy: '' },
        },
        { new: true },
      )
      .lean();
    return this.mapWrapUp(updated);
  }

  /**
   * Confirm the proposals as REAL goals. STUDENT only — the goals
   * are the student's, whichever participant drafted the wrap-up.
   * Every goal is created through the real goalsService under this
   * mentorship with the one target date the student chose. If a
   * creation fails part-way, the goals that DID get created are
   * recorded before the error surfaces, so a retry never duplicates
   * them (it resumes after the recorded count).
   */
  async confirmWrapUp(sessionId: string, userId: string, dto: { targetDate: string }): Promise<any> {
    const targetDate = dto.targetDate;
    const ctx = await this.loadSessionContext(sessionId, userId);
    if (!ctx.isStudent) {
      throw new ForbiddenException('Only the student can confirm these as goals — the goals are theirs.');
    }
    const doc = await this.models.sessionWrapUp.findOne({ sessionId: new Types.ObjectId(sessionId) }).lean();
    if (!doc) {
      throw new BadRequestException('There is no wrap-up for this session yet.');
    }
    const proposals: Array<{ title: string; description: string }> = Array.isArray(doc.proposedItems)
      ? doc.proposedItems
      : [];
    if (proposals.length === 0) {
      throw new BadRequestException('There are no proposed action items to confirm yet — organise the wrap-up first.');
    }
    if (doc.confirmedAt) {
      throw new BadRequestException('These action items were already confirmed as goals.');
    }
    const alreadyCreated: string[] = Array.isArray(doc.confirmedGoalIds) ? [...doc.confirmedGoalIds] : [];
    const createdIds: string[] = [...alreadyCreated];
    try {
      for (let i = alreadyCreated.length; i < proposals.length; i++) {
        const goal = await this.goals.createGoal(ctx.mentorshipId, userId, {
          title: proposals[i].title,
          description: proposals[i].description,
          targetDate,
        });
        createdIds.push(String(goal.id));
      }
    } catch (err) {
      await this.models.sessionWrapUp.findByIdAndUpdate(doc._id, {
        $set: { confirmedGoalIds: createdIds },
      });
      throw err;
    }
    const updated = await this.models.sessionWrapUp
      .findByIdAndUpdate(
        doc._id,
        { $set: { confirmedAt: new Date(), confirmedBy: userId, confirmedGoalIds: createdIds } },
        { new: true },
      )
      .lean();
    return this.mapWrapUp(updated);
  }

  private mapScorecard(doc: any, session?: any) {
    if (!doc) return null;
    return {
      id: doc._id?.toString(),
      sessionId: doc.sessionId?.toString(),
      mentorshipId: doc.mentorshipId?.toString(),
      scoredBy: doc.scoredBy,
      isMockInterview: doc.isMockInterview !== false,
      communication: doc.communication,
      problemSolving: doc.problemSolving,
      technicalDepth: doc.technicalDepth,
      confidence: doc.confidence,
      comment: doc.comment || null,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
      ...(session
        ? {
            sessionTitle: String(session.title || ''),
            sessionStartTime: session.startTime,
          }
        : {}),
    };
  }

  /** The scorecard for a session, or null. Participants only. */
  async getScorecard(sessionId: string, userId: string): Promise<any> {
    await this.loadSessionContext(sessionId, userId);
    const doc = await this.models.sessionScorecard.findOne({ sessionId: new Types.ObjectId(sessionId) }).lean();
    return this.mapScorecard(doc);
  }

  /**
   * Score a session. MENTOR only (the mentorship's own mentor),
   * once per session — submitting again edits the same scorecard.
   * Giving a session a scorecard is what designates it as a mock
   * interview (see the schema note).
   */
  async upsertScorecard(sessionId: string, userId: string, dto: UpsertScorecardDto): Promise<any> {
    const ctx = await this.loadSessionContext(sessionId, userId);
    if (!ctx.isMentor) {
      throw new ForbiddenException('Only the mentor can score this session.');
    }
    if (ctx.session.status === 'CANCELLED') {
      throw new BadRequestException('A cancelled session cannot be scored.');
    }
    const fields = {
      communication: dto.communication,
      problemSolving: dto.problemSolving,
      technicalDepth: dto.technicalDepth,
      confidence: dto.confidence,
      comment: dto.comment?.trim() ? dto.comment.trim() : null,
    };
    const existing = await this.models.sessionScorecard
      .findOne({ sessionId: new Types.ObjectId(sessionId) })
      .lean();
    if (existing) {
      const updated = await this.models.sessionScorecard
        .findByIdAndUpdate(existing._id, { $set: fields }, { new: true })
        .lean();
      return this.mapScorecard(updated);
    }
    const doc = new this.models.sessionScorecard({
      sessionId: new Types.ObjectId(sessionId),
      mentorshipId: new Types.ObjectId(ctx.mentorshipId),
      scoredBy: userId,
      isMockInterview: true,
      ...fields,
    });
    await doc.save();
    return this.mapScorecard(doc.toObject());
  }

  /**
   * Every scorecard the given STUDENT has received, oldest first,
   * with per-category averages computed from those real rows only
   * (plain arithmetic here in code — never the model). A user who
   * is not a student of any scored mentorship simply has none.
   */
  async listScorecardsForStudent(studentUserId: string): Promise<any> {
    const profile = await this.models.studentProfile.findOne({ userId: studentUserId }).lean();
    if (!profile) {
      return { scorecards: [], averages: null, count: 0 };
    }
    const mentorships = await this.models.mentorship
      .find({ studentProfileId: profile._id })
      .lean();
    const mentorshipIds = (mentorships || []).map((m: any) => m._id);
    if (mentorshipIds.length === 0) {
      return { scorecards: [], averages: null, count: 0 };
    }
    const cards = await this.models.sessionScorecard
      .find({ mentorshipId: { $in: mentorshipIds } })
      .sort({ createdAt: 1 })
      .lean();
    const rows: any[] = [];
    for (const card of cards || []) {
      const session = await this.models.session.findById(card.sessionId).lean();
      rows.push(this.mapScorecard(card, session || undefined));
    }
    if (rows.length === 0) {
      return { scorecards: [], averages: null, count: 0 };
    }
    const avg = (key: string) =>
      Math.round((rows.reduce((sum, r) => sum + (typeof r[key] === 'number' ? r[key] : 0), 0) / rows.length) * 10) / 10;
    return {
      scorecards: rows,
      averages: {
        communication: avg('communication'),
        problemSolving: avg('problemSolving'),
        technicalDepth: avg('technicalDepth'),
        confidence: avg('confidence'),
      },
      count: rows.length,
    };
  }
}

export const sessionAiService = new SessionAiService();
