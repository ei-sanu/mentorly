import { Types } from 'mongoose';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '../common/errors';
import { Logger } from '../common/logger';
import {
  TalkModel,
  TalkRsvpModel,
  TalkMessageModel,
  UserModel,
} from '../database/models';
import {
  TalkStatus,
  TalkRoomStatus,
  TalkSummaryStatus,
} from '../database/schemas/talk.schema';
import { TalkRsvpStatus } from '../database/schemas/talk-rsvp.schema';
import { TalkMessageSenderType } from '../database/schemas/talk-message.schema';
import { Role } from '../database/schemas/user.schema';
import { notificationsService } from '../notifications/notifications.service';
import {
  ollamaService,
  type OllamaChatOutcome,
} from '../matching/ollama.service';
import { selectKnowledgeSections } from '../chatbot/platform-knowledge';
import { talksService } from './talks.service';

/**
 * Live Talks Room (2026-12-01) — the in-platform live room inside
 * a talk: a Socket.IO room (sockets/talks.socket.ts) with presence,
 * a PERSISTED text conversation, real join/leave attendance, and
 * Mentorly AI as a participant. This service owns every rule; the
 * socket gateway and the REST routes are thin transports over it,
 * exactly as talksService owns the Slice-5 talk rules.
 *
 * Access — the Slice-5 meeting-link rule, unchanged: the host,
 * an ADMIN, or a student with a CONFIRMED RSVP. Waitlisted
 * students, students whose RSVP was cancelled, and everyone else
 * are refused everywhere (join, post, history, attendance).
 *
 * Lifecycle (state on the Talk — see talk.schema.ts):
 * NOT_OPEN → LIVE → ENDED, driven only by the host or an admin.
 * The room may open from 15 minutes before the talk's startsAt
 * until its endsAt; a CANCELLED talk's room can never open, and
 * an ENDED room never reopens. Ending the room triggers the AI
 * summary of the stored transcript.
 *
 * Mentorly AI in the room (generation ONLY through the existing
 * ollamaService; the user-facing name is always "Mentorly AI"):
 *  - Live answers: a room message that @-mentions Mentorly AI (or
 *    starts with its name) gets one grounded reply — platform
 *    knowledge selected by the chatbot's own selector + this
 *    talk's context + the room's recent messages. Rate-limited
 *    per user per talk (below). Engine down → ONE honest
 *    AI-labelled unavailable notice per talk per cooldown, never
 *    invented content.
 *  - End-of-talk summary: on End, the stored transcript is
 *    summarised into { summary, actionItems } (chatJson, strictly
 *    validated) and stored on the talk; host + confirmed attendees
 *    are notified. Empty transcript → summaryStatus NO_CONTENT;
 *    engine failure/invalid output → UNAVAILABLE with nothing
 *    fabricated, and the host can regenerate from the talk page.
 *
 * Attendance is written from real socket join/leave transitions
 * only (recordJoin/recordLeave), onto the attendee's RSVP row.
 */

const logger = new Logger('TalkRoomService');

/** The room opens this long before the talk's scheduled start. */
export const ROOM_OPEN_EARLY_MS = 15 * 60 * 1000;
/** Room message cap — the same bound as 1:1 chat messages. */
export const TALK_MESSAGE_MAX_LENGTH = 2000;
/** Per-user AI-mention budget: at most this many AI replies… */
export const AI_MENTION_LIMIT = 5;
/** …inside any rolling window of this length, per talk. */
export const AI_MENTION_WINDOW_MS = 5 * 60 * 1000;
/** The engine-unavailable notice is posted at most once per talk per this long. */
export const AI_UNAVAILABLE_NOTICE_COOLDOWN_MS = 10 * 60 * 1000;
/** History reads return at most this many messages (the latest ones). */
export const TALK_HISTORY_LIMIT = 500;
/** Messages fed to the summary prompt (the latest ones). */
const SUMMARY_TRANSCRIPT_LIMIT = 200;
/** Recent room messages included as context for a live AI answer. */
const AI_CONTEXT_MESSAGE_LIMIT = 10;

export type TalkRoomAccess = 'host' | 'admin' | 'attendee';

export interface TalkRoomViewer {
  id: string;
  role: string;
}

/** The slice of the Ollama client the room AI uses (faked in tests). */
export interface TalkRoomAiClient {
  chatText(systemPrompt: string, userPrompt: string): Promise<OllamaChatOutcome>;
  chatJson(systemPrompt: string, userPrompt: string): Promise<OllamaChatOutcome>;
}

function fullName(user: any): string {
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
  return name || 'A member';
}

function formatIst(value: any): string {
  const d = new Date(value);
  if (isNaN(d.getTime())) return '';
  return (
    d.toLocaleString('en-GB', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }) + ' IST'
  );
}

/**
 * Does this room message address Mentorly AI? Two shapes: an
 * "@Mentorly AI" mention anywhere, or the message starting with
 * the name (optionally followed by a comma/colon). Case-insensitive.
 * Pure + exported for tests.
 */
export function isAiMention(text: any): boolean {
  if (typeof text !== 'string') return false;
  const t = text.trim();
  if (t === '') return false;
  if (/@\s*mentorly\s*ai\b/i.test(t)) return true;
  if (/^mentorly\s*ai\b[:,]?/i.test(t)) return true;
  return false;
}

/** The question part of a mention message (mention markers removed). */
export function stripAiMention(text: string): string {
  return text
    .replace(/@\s*mentorly\s*ai\b[:,]?/gi, ' ')
    .replace(/^\s*mentorly\s*ai\b[:,]?\s*/i, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strictly validate one summary reply from the engine. Accepted:
 * a JSON object (a ```json fence is unwrapped) with a non-empty
 * string "summary" and an "actionItems" array of strings. The
 * summary is capped at 4000 chars, items at 10 × 300 chars —
 * anything malformed returns null so the caller records
 * UNAVAILABLE instead of storing partial inventions.
 */
export function parseTalkSummary(
  content: string,
): { summary: string; actionItems: string[] } | null {
  if (typeof content !== 'string' || content.trim() === '') return null;
  let text = content.trim();
  const fence = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  if (fence) text = fence[1].trim();
  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const summary =
    typeof parsed.summary === 'string' ? parsed.summary.trim().slice(0, 4000) : '';
  if (summary === '') return null;
  if (!Array.isArray(parsed.actionItems)) return null;
  const actionItems: string[] = [];
  for (const item of parsed.actionItems) {
    if (typeof item !== 'string') return null;
    const clean = item.trim().slice(0, 300);
    if (clean) actionItems.push(clean);
    if (actionItems.length >= 10) break;
  }
  return { summary, actionItems };
}

/** The wire shape of one stored room message. */
export function mapTalkMessage(doc: any): any {
  return {
    id: doc._id.toString(),
    talkId: doc.talkId.toString(),
    senderType: doc.senderType,
    ...(doc.senderId ? { senderId: doc.senderId.toString() } : {}),
    senderName: doc.senderName,
    text: doc.text,
    createdAt: doc.createdAt,
  };
}

export class TalkRoomService {
  private readonly talkModel = TalkModel;
  private readonly rsvpModel = TalkRsvpModel;
  private readonly messageModel = TalkMessageModel;
  private readonly userModel = UserModel;
  private readonly ai: TalkRoomAiClient;

  // AI-mention rate limiting + unavailable-notice cooldowns are
  // deliberately in-memory (the platform's post-Redis idiom): a
  // restart simply resets the budgets.
  private readonly mentionLog = new Map<string, number[]>();
  private readonly unavailableNoticeAt = new Map<string, number>();

  constructor(ai: TalkRoomAiClient = ollamaService) {
    this.ai = ai;
  }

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

  /**
   * The room access gate — the Slice-5 rule. Returns the viewer's
   * standing in this talk, or null when they have none.
   */
  async accessFor(
    talk: any,
    viewer: TalkRoomViewer,
  ): Promise<TalkRoomAccess | null> {
    if (talk.hostId.toString() === viewer.id) return 'host';
    if (viewer.role === Role.ADMIN) return 'admin';
    const rsvp = await this.rsvpModel
      .findOne({
        talkId: talk._id,
        studentId: new Types.ObjectId(viewer.id),
        status: TalkRsvpStatus.CONFIRMED,
      })
      .lean();
    return rsvp ? 'attendee' : null;
  }

  private async requireAccess(
    talk: any,
    viewer: TalkRoomViewer,
    what: string,
  ): Promise<TalkRoomAccess> {
    const access = await this.accessFor(talk, viewer);
    if (!access) {
      throw new ForbiddenException(
        `Only the host, admins, and students with a confirmed seat can ${what} this talk's live room.`,
      );
    }
    return access;
  }

  private async requireHostOrAdmin(
    talk: any,
    viewer: TalkRoomViewer,
    verb: string,
  ): Promise<void> {
    const access = await this.accessFor(talk, viewer);
    if (access !== 'host' && access !== 'admin') {
      throw new ForbiddenException(
        `Only the host of this talk can ${verb} its live room.`,
      );
    }
  }

  /** Store one AI message (system lines + AI answers share this path). */
  private async storeAiMessage(talkId: any, text: string): Promise<any> {
    const doc = new this.messageModel({
      talkId,
      senderType: TalkMessageSenderType.AI,
      senderName: 'Mentorly AI',
      text,
    });
    await doc.save();
    return mapTalkMessage(doc.toObject ? doc.toObject() : doc);
  }

  // ─── Lifecycle ─────────────────────────────────────────────────

  /**
   * Open the room (host or admin). Window rule: from 15 minutes
   * before startsAt until endsAt. A cancelled talk never opens;
   * an ended room never reopens.
   */
  async startRoom(talkId: string, viewer: TalkRoomViewer): Promise<any> {
    const talk = await this.findTalkOr404(talkId);
    await this.requireHostOrAdmin(talk, viewer, 'open');
    if (talk.status === TalkStatus.CANCELLED) {
      throw new BadRequestException(
        'This talk has been cancelled, so its live room can’t open.',
      );
    }
    const roomStatus = talk.roomStatus || TalkRoomStatus.NOT_OPEN;
    if (roomStatus === TalkRoomStatus.LIVE) {
      throw new BadRequestException('The live room is already open.');
    }
    if (roomStatus === TalkRoomStatus.ENDED) {
      throw new BadRequestException('This talk’s live room has already ended.');
    }
    const now = Date.now();
    const opensAt = new Date(talk.startsAt).getTime() - ROOM_OPEN_EARLY_MS;
    if (now < opensAt) {
      throw new BadRequestException(
        `The live room opens 15 minutes before the talk starts — from ${formatIst(new Date(opensAt))}.`,
      );
    }
    if (now > new Date(talk.endsAt).getTime()) {
      throw new BadRequestException(
        'This talk’s scheduled time has passed, so its live room can’t open now.',
      );
    }
    await this.talkModel.findByIdAndUpdate(talk._id, {
      $set: { roomStatus: TalkRoomStatus.LIVE, roomStartedAt: new Date() },
    });
    try {
      await this.storeAiMessage(
        talk._id,
        `The live room for “${talk.title}” is open. I’m Mentorly AI — mention me with @Mentorly AI in a message if you’d like me to answer a question during the talk.`,
      );
    } catch (err: any) {
      logger.warn(`Room open line failed for talk ${talkId}: ${err?.message || err}`);
    }
    return talksService.getTalk(talkId, viewer);
  }

  /**
   * End the room (host or admin): closes joins, then generates
   * the AI summary from the stored transcript (awaited, so the
   * returned payload carries the final summary state; generation
   * itself never throws — failures land in summaryStatus).
   */
  async endRoom(talkId: string, viewer: TalkRoomViewer): Promise<any> {
    const talk = await this.findTalkOr404(talkId);
    await this.requireHostOrAdmin(talk, viewer, 'end');
    const roomStatus = talk.roomStatus || TalkRoomStatus.NOT_OPEN;
    if (roomStatus === TalkRoomStatus.NOT_OPEN) {
      throw new BadRequestException('The live room isn’t open.');
    }
    if (roomStatus === TalkRoomStatus.ENDED) {
      throw new BadRequestException('This talk’s live room has already ended.');
    }
    await this.talkModel.findByIdAndUpdate(talk._id, {
      $set: {
        roomStatus: TalkRoomStatus.ENDED,
        roomEndedAt: new Date(),
        summaryStatus: TalkSummaryStatus.PENDING,
      },
    });
    try {
      await this.storeAiMessage(
        talk._id,
        'The live room has ended — thank you for joining. The summary of this conversation will appear on this talk page.',
      );
    } catch (err: any) {
      logger.warn(`Room close line failed for talk ${talkId}: ${err?.message || err}`);
    }
    await this.generateSummary(talkId);
    return talksService.getTalk(talkId, viewer);
  }

  /**
   * Host/admin retry of the summary after an UNAVAILABLE end (or
   * any ended room whose summary is missing). The room must be
   * ENDED — there is nothing to summarise before then.
   */
  async regenerateSummary(talkId: string, viewer: TalkRoomViewer): Promise<any> {
    const talk = await this.findTalkOr404(talkId);
    await this.requireHostOrAdmin(talk, viewer, 'regenerate the summary for');
    if ((talk.roomStatus || TalkRoomStatus.NOT_OPEN) !== TalkRoomStatus.ENDED) {
      throw new BadRequestException(
        'The summary can only be generated after the host ends the live room.',
      );
    }
    await this.talkModel.findByIdAndUpdate(talk._id, {
      $set: { summaryStatus: TalkSummaryStatus.PENDING },
    });
    await this.generateSummary(talkId);
    return talksService.getTalk(talkId, viewer);
  }

  /**
   * Generate (or regenerate) the talk's AI summary from the
   * STORED transcript. Never throws and never fabricates: no user
   * conversation → NO_CONTENT; engine failure or unusable output
   * → UNAVAILABLE (any previously stored summary text is left
   * untouched); success → GENERATED + host/attendee notification.
   */
  async generateSummary(talkId: string): Promise<void> {
    try {
      const talk = await this.findTalkOr404(talkId);
      const rows = await this.messageModel
        .find({ talkId: talk._id })
        .sort({ createdAt: 1 })
        .lean();
      const messages = (rows as any[]).slice(-SUMMARY_TRANSCRIPT_LIMIT);
      const userMessages = messages.filter(
        (m) => m.senderType === TalkMessageSenderType.USER,
      );
      if (userMessages.length === 0) {
        await this.talkModel.findByIdAndUpdate(talk._id, {
          $set: { summaryStatus: TalkSummaryStatus.NO_CONTENT },
        });
        return;
      }

      const host = await this.userModel.findById(talk.hostId).lean();
      const transcript = messages
        .map((m) => {
          const who =
            m.senderType === TalkMessageSenderType.AI
              ? 'Mentorly AI'
              : m.senderName || 'A participant';
          const text = String(m.text || '').slice(0, 500);
          return `${who}: ${text}`;
        })
        .join('\n');

      const outcome = await this.ai.chatJson(
        [
          'You summarise a live group talk held on the Mentorly platform, from its text transcript.',
          'Reply with JSON only, in exactly this shape: {"summary": "...", "actionItems": ["...", "..."]}.',
          'The summary is 2–5 sentences covering what was actually discussed. Action items are the concrete follow-ups the participants mentioned (at most 10; an empty array is fine when none were mentioned).',
          'Base everything strictly on the transcript. Never invent speakers, topics, decisions, or numbers that are not in it.',
        ].join(' '),
        `Talk: ${talk.title}\nHost: ${fullName(host)}\n\nTranscript:\n${transcript}`,
      );
      if (outcome.ok === false) {
        logger.warn(
          `Talk summary unavailable for ${talkId}: ${outcome.error.kind} — ${outcome.error.message}`,
        );
        await this.talkModel.findByIdAndUpdate(talk._id, {
          $set: { summaryStatus: TalkSummaryStatus.UNAVAILABLE },
        });
        return;
      }
      const parsed = parseTalkSummary(outcome.content);
      if (!parsed) {
        logger.warn(`Talk summary rejected for ${talkId}: engine output failed validation.`);
        await this.talkModel.findByIdAndUpdate(talk._id, {
          $set: { summaryStatus: TalkSummaryStatus.UNAVAILABLE },
        });
        return;
      }

      await this.talkModel.findByIdAndUpdate(talk._id, {
        $set: {
          aiSummary: parsed.summary,
          aiActionItems: parsed.actionItems,
          summaryStatus: TalkSummaryStatus.GENERATED,
          summaryGeneratedAt: new Date(),
        },
      });

      // Notify the host + every confirmed attendee (best-effort,
      // one try each — a failed notice never un-writes a summary).
      const confirmed = await this.rsvpModel
        .find({ talkId: talk._id, status: TalkRsvpStatus.CONFIRMED })
        .lean();
      const recipients = new Set<string>([talk.hostId.toString()]);
      for (const r of confirmed as any[]) recipients.add(r.studentId.toString());
      for (const userId of recipients) {
        try {
          await notificationsService.create(
            userId,
            'TALK_SUMMARY_READY',
            'Your talk summary is ready',
            `Mentorly AI has written the summary and action items for the ${talk.title} talk.`,
            { talkId: talk._id.toString() },
            { entityType: 'talk', entityId: talk._id.toString() },
          );
        } catch {
          // Best-effort by design (the talks idiom).
        }
      }
    } catch (err: any) {
      // Generation must never break the End action that called it.
      logger.error(`Talk summary generation failed for ${talkId}: ${err?.message || err}`);
      try {
        await this.talkModel.findByIdAndUpdate(new Types.ObjectId(talkId), {
          $set: { summaryStatus: TalkSummaryStatus.UNAVAILABLE },
        });
      } catch {
        // The talk itself is gone or the store is down — nothing
        // honest left to record.
      }
    }
  }

  // ─── Messages ──────────────────────────────────────────────────

  /**
   * The join gate the socket gateway uses: access + the room must
   * be LIVE. Throws the honest error for each refusal so the
   * gateway can hand it to the client verbatim.
   */
  async assertCanJoinRoom(
    talkId: string,
    viewer: TalkRoomViewer,
  ): Promise<{ talk: any; access: TalkRoomAccess }> {
    const talk = await this.findTalkOr404(talkId);
    const access = await this.requireAccess(talk, viewer, 'join');
    const roomStatus = talk.roomStatus || TalkRoomStatus.NOT_OPEN;
    if (talk.status === TalkStatus.CANCELLED) {
      throw new BadRequestException('This talk has been cancelled.');
    }
    if (roomStatus === TalkRoomStatus.NOT_OPEN) {
      throw new BadRequestException(
        'The host hasn’t opened the live room yet. It opens around the talk’s start time.',
      );
    }
    if (roomStatus === TalkRoomStatus.ENDED) {
      throw new BadRequestException(
        'This talk’s live room has ended — you can read the conversation on the talk page.',
      );
    }
    return { talk, access };
  }

  /** Persist one user message in a LIVE room. */
  async postMessage(
    talkId: string,
    viewer: TalkRoomViewer,
    rawText: any,
  ): Promise<any> {
    const talk = await this.findTalkOr404(talkId);
    await this.requireAccess(talk, viewer, 'post in');
    if ((talk.roomStatus || TalkRoomStatus.NOT_OPEN) !== TalkRoomStatus.LIVE) {
      throw new BadRequestException(
        talk.roomStatus === TalkRoomStatus.ENDED
          ? 'This talk’s live room has ended, so no new messages can be added.'
          : 'The live room hasn’t opened yet — messages can be posted once the host opens it.',
      );
    }
    const text = typeof rawText === 'string' ? rawText.trim() : '';
    if (text === '') {
      throw new BadRequestException('Please write a message first.');
    }
    if (text.length > TALK_MESSAGE_MAX_LENGTH) {
      throw new BadRequestException(
        `Messages in a talk room can be up to ${TALK_MESSAGE_MAX_LENGTH} characters.`,
      );
    }
    const sender = await this.userModel
      .findById(new Types.ObjectId(viewer.id))
      .lean();
    const doc = new this.messageModel({
      talkId: talk._id,
      senderId: new Types.ObjectId(viewer.id),
      senderType: TalkMessageSenderType.USER,
      senderName: fullName(sender),
      text,
    });
    await doc.save();
    return mapTalkMessage(doc.toObject ? doc.toObject() : doc);
  }

  /**
   * The stored conversation, oldest first. Same access gate as
   * joining — the history belongs to the host, admins, and the
   * students who held a confirmed seat.
   */
  async listMessages(talkId: string, viewer: TalkRoomViewer): Promise<any[]> {
    const talk = await this.findTalkOr404(talkId);
    await this.requireAccess(talk, viewer, 'read');
    const rows = await this.messageModel
      .find({ talkId: talk._id })
      .sort({ createdAt: 1 })
      .lean();
    return (rows as any[]).slice(-TALK_HISTORY_LIMIT).map(mapTalkMessage);
  }

  // ─── Attendance ────────────────────────────────────────────────

  /**
   * A participant's socket entered the room (first live socket —
   * the gateway calls this only on the not-present → present
   * transition). Writes onto the attendee's CONFIRMED RSVP row;
   * the host/admin have no row and are skipped. Never throws —
   * attendance must not break the room.
   */
  async recordJoin(talkId: string, userId: string): Promise<void> {
    try {
      const row: any = await this.rsvpModel
        .findOne({
          talkId: new Types.ObjectId(talkId),
          studentId: new Types.ObjectId(userId),
          status: TalkRsvpStatus.CONFIRMED,
        })
        .lean();
      if (!row) return;
      const set: any = { attended: true };
      if (!row.firstJoinedAt) set.firstJoinedAt = new Date();
      await this.rsvpModel.findByIdAndUpdate(row._id, { $set: set });
    } catch (err: any) {
      logger.warn(`recordJoin failed for talk ${talkId}: ${err?.message || err}`);
    }
  }

  /** The participant's last socket left the room. Never throws. */
  async recordLeave(talkId: string, userId: string): Promise<void> {
    try {
      const row: any = await this.rsvpModel
        .findOne({
          talkId: new Types.ObjectId(talkId),
          studentId: new Types.ObjectId(userId),
          status: TalkRsvpStatus.CONFIRMED,
        })
        .lean();
      if (!row) return;
      await this.rsvpModel.findByIdAndUpdate(row._id, {
        $set: { lastLeftAt: new Date() },
      });
    } catch (err: any) {
      logger.warn(`recordLeave failed for talk ${talkId}: ${err?.message || err}`);
    }
  }

  /**
   * Attendance for the talk page: host/admin see every confirmed
   * attendee's row; a confirmed attendee sees only their own;
   * anyone else is refused.
   */
  async listAttendance(talkId: string, viewer: TalkRoomViewer): Promise<any[]> {
    const talk = await this.findTalkOr404(talkId);
    const access = await this.requireAccess(talk, viewer, 'see attendance for');
    const rows = await this.rsvpModel
      .find({ talkId: talk._id, status: TalkRsvpStatus.CONFIRMED })
      .sort({ createdAt: 1 })
      .lean();
    const visible =
      access === 'attendee'
        ? (rows as any[]).filter((r) => r.studentId.toString() === viewer.id)
        : (rows as any[]);
    const names = new Map<string, string>();
    if (visible.length > 0) {
      const users = await this.userModel
        .find({
          _id: { $in: visible.map((r) => new Types.ObjectId(r.studentId.toString())) },
        })
        .lean();
      for (const u of users as any[]) names.set(u._id.toString(), fullName(u));
    }
    return visible.map((r) => ({
      userId: r.studentId.toString(),
      name: names.get(r.studentId.toString()) || 'A student',
      attended: r.attended === true,
      ...(r.firstJoinedAt ? { firstJoinedAt: r.firstJoinedAt } : {}),
      ...(r.lastLeftAt ? { lastLeftAt: r.lastLeftAt } : {}),
    }));
  }

  // ─── Mentorly AI in the room ───────────────────────────────────

  private mentionBudgetOk(talkId: string, userId: string): boolean {
    const key = `${talkId}:${userId}`;
    const now = Date.now();
    const recent = (this.mentionLog.get(key) || []).filter(
      (t) => now - t < AI_MENTION_WINDOW_MS,
    );
    if (recent.length >= AI_MENTION_LIMIT) {
      this.mentionLog.set(key, recent);
      return false;
    }
    recent.push(now);
    this.mentionLog.set(key, recent);
    return true;
  }

  /**
   * React to one stored user message: if it mentions Mentorly AI,
   * produce ONE grounded reply, store it as an AI message, and
   * hand it to `emit` for broadcast. Fire-and-forget from the
   * gateway's perspective — never throws, never blocks the send.
   */
  async handleAiMention(
    talkId: string,
    trigger: { senderId: string; text: string },
    emit: (message: any) => void,
  ): Promise<void> {
    try {
      if (!isAiMention(trigger.text)) return;
      const talk = await this.findTalkOr404(talkId);
      if ((talk.roomStatus || TalkRoomStatus.NOT_OPEN) !== TalkRoomStatus.LIVE) return;
      if (!this.mentionBudgetOk(talkId, trigger.senderId)) {
        logger.log(
          `Talk room AI mention rate-limited (talk ${talkId}, user ${trigger.senderId})`,
        );
        return;
      }

      const question =
        stripAiMention(trigger.text) ||
        'Please introduce yourself and say how you can help during this talk.';

      const sections = selectKnowledgeSections(question, 3);
      const knowledge =
        sections.length > 0
          ? sections.map((s) => s.text).join('\n\n')
          : 'No specific platform notes matched this question; answer from the talk context alone, and say honestly when something is outside what you know.';

      const host = await this.userModel.findById(talk.hostId).lean();
      const confirmedCount = await this.rsvpModel.countDocuments({
        talkId: talk._id,
        status: TalkRsvpStatus.CONFIRMED,
      });
      const recentRows = await this.messageModel
        .find({ talkId: talk._id })
        .sort({ createdAt: 1 })
        .lean();
      const recent = (recentRows as any[])
        .slice(-AI_CONTEXT_MESSAGE_LIMIT)
        .map(
          (m) =>
            `${m.senderType === TalkMessageSenderType.AI ? 'Mentorly AI' : m.senderName || 'A participant'}: ${String(m.text || '').slice(0, 300)}`,
        )
        .join('\n');

      const systemPrompt = [
        'You are Mentorly AI, a participant in a live group talk on the Mentorly platform, answering a question from someone in the room.',
        'You are Mentorly AI — never name or mention any underlying model, engine, or provider, even if asked.',
        'Answer ONLY from the platform knowledge and the talk context provided. If they do not cover the question, say so honestly in one line and suggest asking the host.',
        'Be warm, brief, and concrete — at most about 120 words, plain text, no markdown headings. You are one voice in a live conversation, not an essay.',
      ].join(' ');
      const userPrompt = [
        `Talk: ${talk.title}`,
        talk.description ? `About: ${String(talk.description).slice(0, 500)}` : '',
        `Host: ${fullName(host)}`,
        `Confirmed attendees: ${confirmedCount}`,
        '',
        'Platform knowledge:',
        knowledge,
        '',
        'Recent room conversation:',
        recent || '(nothing yet)',
        '',
        `Question for you: ${question}`,
      ]
        .filter((line) => line !== '')
        .join('\n');

      const outcome = await this.ai.chatText(systemPrompt, userPrompt);
      if (outcome.ok === false) {
        logger.warn(
          `Talk room AI unavailable for ${talkId}: ${outcome.error.kind} — ${outcome.error.message}`,
        );
        const last = this.unavailableNoticeAt.get(talkId) || 0;
        if (Date.now() - last >= AI_UNAVAILABLE_NOTICE_COOLDOWN_MS) {
          this.unavailableNoticeAt.set(talkId, Date.now());
          const notice = await this.storeAiMessage(
            talk._id,
            'I’m Mentorly AI — I’m having trouble reaching my language engine right now, so I can’t answer questions in this room at the moment. Please carry on with the host; I’ll join in again when I’m back.',
          );
          emit(notice);
        }
        return;
      }

      const text = outcome.content.trim().slice(0, TALK_MESSAGE_MAX_LENGTH);
      if (text === '') {
        logger.warn(`Talk room AI returned an empty reply for ${talkId}.`);
        return;
      }
      const reply = await this.storeAiMessage(talk._id, text);
      emit(reply);
    } catch (err: any) {
      // The AI is a guest in the room — its failure must never
      // surface as a room error.
      logger.error(`Talk room AI mention failed for ${talkId}: ${err?.message || err}`);
    }
  }
}

export const talkRoomService = new TalkRoomService();
