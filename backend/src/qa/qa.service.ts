import { Types } from 'mongoose';
import {
  ForbiddenException,
  NotFoundException,
} from '../common/errors';
import {
  QaAnswerModel,
  QaHelpfulVoteModel,
  QaQuestionModel,
  UserModel,
} from '../database/models';
import { Role } from '../database/schemas/user.schema';
import { notificationsService } from '../notifications/notifications.service';
import { CreateQuestionDto } from './dto/create-question.dto';
import { CreateAnswerDto } from './dto/create-answer.dto';

/**
 * The community Q&A board (Programme Slice 6, 2026-11-30) —
 * students post questions, verified alumni / mentors (and any
 * other signed-in member) answer them asynchronously, and good
 * answers become the community's searchable knowledge. This
 * service is also the corpus behind Mentorly AI's "Ask the alumni
 * network": getCommunityCorpus() below is the ONLY read the
 * chatbot's community path uses, and it returns board content
 * only — questions, answers, and their authors' names + roles.
 *
 * Rules, enforced here (the routes add requireAuth on top; the
 * role-pending fence in requireAuth means a PENDING user never
 * reaches this module at all):
 *  - the author of a question or answer is ALWAYS the
 *    authenticated requester — a method argument, never a body
 *    field; the author's role is read from their account and
 *    stored on the row, so an alumnus answer is distinguishable
 *    from a peer's;
 *  - exactly one accepted answer per question: only the
 *    question's own author can accept or unaccept, and accepting
 *    one answer clears the mark from any other in the same call;
 *  - helpful votes are one row per (answer, user) in their own
 *    collection: voting again removes the row, so a count is a
 *    real countDocuments and can never double-count;
 *  - notifications (a new answer → the question's author; an
 *    acceptance → the answer's author) go through
 *    notificationsService, best-effort: a notification failure
 *    never fails the saved post, and nobody is ever notified
 *    about their own action;
 *  - deletes are HARD deletes, the calendar-notes convention for
 *    a member's own content: the author can delete their own
 *    question (its answers and their votes go with it) or their
 *    own answer (its votes go with it); an ADMIN can delete any
 *    question or answer (moderation). Nobody else can delete
 *    anything;
 *  - payloads are built field by field and carry an author as
 *    { id, name, role } ONLY — no email, phone, or Clerk id ever
 *    appears in a board payload.
 *
 * Search is the codebase's own idiom (the officer directories):
 * the user's text is regex-escaped and matched case-insensitively
 * over title, body, and tags. There is no text index and no
 * external search service.
 */

function fullName(user: any): string {
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
  return name || 'A member';
}

/** The officer-directory escape: user text can never become a regex. */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Tags as the board stores them: trimmed, lowercased, internal
 * whitespace collapsed, empties dropped, duplicates removed,
 * at most three (the DTO already bounds count and length).
 */
export function normaliseQaTags(tags?: string[]): string[] {
  const out: string[] = [];
  for (const raw of tags || []) {
    const tag = String(raw || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (tag && !out.includes(tag)) out.push(tag);
    if (out.length === 3) break;
  }
  return out;
}

export class QaService {
  private readonly questionModel = QaQuestionModel;
  private readonly answerModel = QaAnswerModel;
  private readonly voteModel = QaHelpfulVoteModel;
  private readonly userModel = UserModel;

  /** Names + roles for a set of user ids, in one read. */
  private async authorsById(
    userIds: string[],
  ): Promise<Map<string, { id: string; name: string; role: string }>> {
    const unique = [...new Set(userIds.filter(Boolean))];
    const map = new Map<string, { id: string; name: string; role: string }>();
    if (unique.length === 0) return map;
    const users = await this.userModel
      .find({ _id: { $in: unique.map((id) => new Types.ObjectId(id)) } })
      .lean();
    for (const u of users as any[]) {
      map.set(u._id.toString(), {
        id: u._id.toString(),
        name: fullName(u),
        role: u.role,
      });
    }
    return map;
  }

  /** Answer counts + accepted flags for a set of questions, in one read. */
  private async answerStats(
    questionIds: string[],
  ): Promise<Map<string, { count: number; hasAccepted: boolean }>> {
    const stats = new Map<string, { count: number; hasAccepted: boolean }>();
    for (const id of questionIds) stats.set(id, { count: 0, hasAccepted: false });
    if (questionIds.length === 0) return stats;
    const answers = await this.answerModel
      .find({ questionId: { $in: questionIds.map((id: string) => new Types.ObjectId(id)) } })
      .lean();
    for (const a of answers as any[]) {
      const entry = stats.get(a.questionId.toString());
      if (!entry) continue;
      entry.count += 1;
      if (a.accepted) entry.hasAccepted = true;
    }
    return stats;
  }

  private mapQuestion(
    q: any,
    author: { id: string; name: string; role: string } | undefined,
    stats: { count: number; hasAccepted: boolean },
  ): any {
    return {
      id: q._id.toString(),
      title: q.title,
      body: q.body,
      tags: Array.isArray(q.tags) ? q.tags : [],
      author: author || {
        id: q.authorId.toString(),
        name: 'A member',
        role: q.authorRole,
      },
      answerCount: stats.count,
      hasAcceptedAnswer: stats.hasAccepted,
      createdAt: q.createdAt,
      updatedAt: q.updatedAt,
    };
  }

  private mapAnswer(
    a: any,
    author: { id: string; name: string; role: string } | undefined,
    helpfulCount: number,
    viewerHasVoted: boolean,
  ): any {
    return {
      id: a._id.toString(),
      questionId: a.questionId.toString(),
      body: a.body,
      accepted: !!a.accepted,
      helpfulCount,
      viewerHasVoted,
      author: author || {
        id: a.authorId.toString(),
        name: 'A member',
        role: a.authorRole,
      },
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
    };
  }

  private async findQuestionOr404(questionId: string): Promise<any> {
    const question = await this.questionModel
      .findById(new Types.ObjectId(questionId))
      .lean();
    if (!question) {
      throw new NotFoundException(
        "We couldn't find that question. It may have been removed.",
      );
    }
    return question;
  }

  /** Post a question as the authenticated member. */
  async createQuestion(
    authorId: string,
    authorRole: string,
    dto: CreateQuestionDto,
  ): Promise<any> {
    const question = new this.questionModel({
      authorId: new Types.ObjectId(authorId),
      authorRole,
      title: (dto.title || '').trim(),
      body: (dto.body || '').trim(),
      tags: normaliseQaTags(dto.tags),
    });
    await question.save();
    const saved = question.toObject();
    const authors = await this.authorsById([authorId]);
    return this.mapQuestion(saved, authors.get(authorId), { count: 0, hasAccepted: false });
  }

  /**
   * The board: newest first, with an optional text search
   * (title / body / tags), an optional single-tag filter, and an
   * optional unanswered-only filter (questions nobody has
   * answered yet). Counts and accepted flags are real reads over
   * the answers collection.
   */
  async listQuestions(opts?: {
    search?: string;
    tag?: string;
    unanswered?: boolean;
    limit?: number;
  }): Promise<any[]> {
    const filter: any = {};
    const search = (opts?.search || '').trim();
    if (search) {
      const rx = new RegExp(escapeRegExp(search), 'i');
      filter.$or = [
        { title: { $regex: rx } },
        { body: { $regex: rx } },
        { tags: { $regex: rx } },
      ];
    }
    const tag = normaliseQaTags(opts?.tag ? [opts.tag] : [])[0];
    if (tag) filter.tags = tag;
    const limit = Math.min(Math.max(opts?.limit || 100, 1), 200);
    const rows = await this.questionModel
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();
    const stats = await this.answerStats(rows.map((r: any) => r._id.toString()));
    const authors = await this.authorsById(rows.map((r: any) => r.authorId.toString()));
    let mapped = rows.map((r: any) =>
      this.mapQuestion(r, authors.get(r.authorId.toString()), stats.get(r._id.toString())!),
    );
    if (opts?.unanswered) {
      mapped = mapped.filter((q: any) => q.answerCount === 0);
    }
    return mapped;
  }

  /**
   * One question in full, with its answers ordered the way the
   * board reads them: the accepted answer first, then by helpful
   * votes, then oldest first. Each answer carries the viewer's
   * own vote state, from the votes collection — never a guess.
   */
  async getQuestion(questionId: string, viewerId?: string): Promise<any> {
    const question = await this.findQuestionOr404(questionId);
    const answers = await this.answerModel
      .find({ questionId: question._id })
      .lean();
    const answerIds = (answers as any[]).map((a) => a._id.toString());
    const votes = answerIds.length
      ? await this.voteModel
          .find({ answerId: { $in: answerIds.map((id) => new Types.ObjectId(id)) } })
          .lean()
      : [];
    const helpfulByAnswer = new Map<string, number>();
    const viewerVoted = new Set<string>();
    for (const v of votes as any[]) {
      const key = v.answerId.toString();
      helpfulByAnswer.set(key, (helpfulByAnswer.get(key) || 0) + 1);
      if (viewerId && v.userId.toString() === viewerId) viewerVoted.add(key);
    }
    const authorIds = [
      question.authorId.toString(),
      ...(answers as any[]).map((a) => a.authorId.toString()),
    ];
    const authors = await this.authorsById(authorIds);
    const sorted = [...(answers as any[])].sort((a, b) => {
      if (!!a.accepted !== !!b.accepted) return a.accepted ? -1 : 1;
      const byHelpful =
        (helpfulByAnswer.get(b._id.toString()) || 0) -
        (helpfulByAnswer.get(a._id.toString()) || 0);
      if (byHelpful !== 0) return byHelpful;
      return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    });
    const detail = this.mapQuestion(
      question,
      authors.get(question.authorId.toString()),
      {
        count: sorted.length,
        hasAccepted: sorted.some((a) => !!a.accepted),
      },
    );
    detail.answers = sorted.map((a) =>
      this.mapAnswer(
        a,
        authors.get(a.authorId.toString()),
        helpfulByAnswer.get(a._id.toString()) || 0,
        viewerVoted.has(a._id.toString()),
      ),
    );
    return detail;
  }

  /** Answer a question as the authenticated member. */
  async createAnswer(
    questionId: string,
    authorId: string,
    authorRole: string,
    dto: CreateAnswerDto,
  ): Promise<any> {
    const question = await this.findQuestionOr404(questionId);
    const answer = new this.answerModel({
      questionId: question._id,
      authorId: new Types.ObjectId(authorId),
      authorRole,
      body: (dto.body || '').trim(),
      accepted: false,
    });
    await answer.save();
    const saved = answer.toObject();

    // Tell the question's author — best-effort, and never about
    // their own answer (the placement/programme pattern).
    if (question.authorId.toString() !== authorId) {
      try {
        const authors = await this.authorsById([authorId]);
        const answererName = authors.get(authorId)?.name || 'A member';
        await notificationsService.create(
          question.authorId.toString(),
          'QA_ANSWER',
          'New answer on your question',
          `${answererName} answered your question "${question.title}".`,
          { questionId: question._id.toString() },
          {
            actorName: answererName,
            entityType: 'question',
            entityId: question._id.toString(),
          },
        );
      } catch {
        // The answer is saved; a missed notification must not
        // turn a successful post into an error worth retrying.
      }
    }

    const authors = await this.authorsById([authorId]);
    return this.mapAnswer(saved, authors.get(authorId), 0, false);
  }

  /**
   * Mark one answer as the accepted answer. Only the question's
   * own author can do this; accepting moves the mark — any other
   * accepted answer on the question is cleared in the same call,
   * so there is never more than one.
   */
  async acceptAnswer(
    questionId: string,
    answerId: string,
    requesterId: string,
  ): Promise<any> {
    const question = await this.findQuestionOr404(questionId);
    if (question.authorId.toString() !== requesterId) {
      throw new ForbiddenException(
        'Only the person who asked this question can accept an answer.',
      );
    }
    const answer = await this.answerModel
      .findById(new Types.ObjectId(answerId))
      .lean();
    if (!answer || (answer as any).questionId.toString() !== question._id.toString()) {
      throw new NotFoundException(
        "We couldn't find that answer on this question.",
      );
    }
    const currentlyAccepted = await this.answerModel
      .find({ questionId: question._id, accepted: true })
      .lean();
    for (const other of currentlyAccepted as any[]) {
      if (other._id.toString() !== answerId) {
        await this.answerModel.findByIdAndUpdate(other._id, {
          $set: { accepted: false },
        });
      }
    }
    if (!(answer as any).accepted) {
      await this.answerModel.findByIdAndUpdate((answer as any)._id, {
        $set: { accepted: true },
      });
      // Tell the answer's author — best-effort, never themselves.
      if ((answer as any).authorId.toString() !== requesterId) {
        try {
          const authors = await this.authorsById([requesterId]);
          const askerName = authors.get(requesterId)?.name || 'A member';
          await notificationsService.create(
            (answer as any).authorId.toString(),
            'QA_ANSWER_ACCEPTED',
            'Your answer was accepted',
            `${askerName} accepted your answer on "${question.title}".`,
            { questionId: question._id.toString() },
            {
              actorName: askerName,
              entityType: 'question',
              entityId: question._id.toString(),
            },
          );
        } catch {
          // The mark is saved; a missed notification changes nothing.
        }
      }
    }
    return this.getQuestion(question._id.toString(), requesterId);
  }

  /** Remove the accepted mark — the question's author only. */
  async unacceptAnswer(
    questionId: string,
    answerId: string,
    requesterId: string,
  ): Promise<any> {
    const question = await this.findQuestionOr404(questionId);
    if (question.authorId.toString() !== requesterId) {
      throw new ForbiddenException(
        'Only the person who asked this question can accept an answer.',
      );
    }
    const answer = await this.answerModel
      .findById(new Types.ObjectId(answerId))
      .lean();
    if (!answer || (answer as any).questionId.toString() !== question._id.toString()) {
      throw new NotFoundException(
        "We couldn't find that answer on this question.",
      );
    }
    if ((answer as any).accepted) {
      await this.answerModel.findByIdAndUpdate((answer as any)._id, {
        $set: { accepted: false },
      });
    }
    return this.getQuestion(question._id.toString(), requesterId);
  }

  /**
   * Toggle the caller's helpful vote on one answer: a first vote
   * adds the row, a second removes it. The returned count is a
   * fresh countDocuments — the real number, every time.
   */
  async toggleHelpful(answerId: string, userId: string): Promise<any> {
    const answer = await this.answerModel
      .findById(new Types.ObjectId(answerId))
      .lean();
    if (!answer) {
      throw new NotFoundException(
        "We couldn't find that answer. It may have been removed.",
      );
    }
    const answerObjectId = (answer as any)._id;
    const userObjectId = new Types.ObjectId(userId);
    const existing = await this.voteModel
      .findOne({ answerId: answerObjectId, userId: userObjectId })
      .lean();
    let viewerHasVoted: boolean;
    if (existing) {
      await this.voteModel.deleteOne({ _id: (existing as any)._id });
      viewerHasVoted = false;
    } else {
      const vote = new this.voteModel({
        answerId: answerObjectId,
        userId: userObjectId,
      });
      await vote.save();
      viewerHasVoted = true;
    }
    const helpfulCount = await this.voteModel.countDocuments({
      answerId: answerObjectId,
    });
    return {
      answerId: answerObjectId.toString(),
      helpfulCount,
      viewerHasVoted,
    };
  }

  /** The questions the requester has posted, newest first. */
  async listMyQuestions(userId: string): Promise<any[]> {
    const rows = await this.questionModel
      .find({ authorId: new Types.ObjectId(userId) })
      .sort({ createdAt: -1 })
      .lean();
    const stats = await this.answerStats(rows.map((r: any) => r._id.toString()));
    const authors = await this.authorsById([userId]);
    return rows.map((r: any) =>
      this.mapQuestion(r, authors.get(userId), stats.get(r._id.toString())!),
    );
  }

  /** The answers the requester has written, newest first, with their questions. */
  async listMyAnswers(userId: string): Promise<any[]> {
    const rows = await this.answerModel
      .find({ authorId: new Types.ObjectId(userId) })
      .sort({ createdAt: -1 })
      .lean();
    if (rows.length === 0) return [];
    const questionIds = [...new Set(rows.map((r: any) => r.questionId.toString()))];
    const questions = await this.questionModel
      .find({ _id: { $in: questionIds.map((id: string) => new Types.ObjectId(id)) } })
      .lean();
    const titleById = new Map(
      (questions as any[]).map((q) => [q._id.toString(), q.title]),
    );
    const answerIds = rows.map((r: any) => r._id.toString());
    const votes = await this.voteModel
      .find({ answerId: { $in: answerIds.map((id) => new Types.ObjectId(id)) } })
      .lean();
    const helpfulByAnswer = new Map<string, number>();
    for (const v of votes as any[]) {
      const key = v.answerId.toString();
      helpfulByAnswer.set(key, (helpfulByAnswer.get(key) || 0) + 1);
    }
    const authors = await this.authorsById([userId]);
    return rows.map((r: any) => ({
      ...this.mapAnswer(
        r,
        authors.get(userId),
        helpfulByAnswer.get(r._id.toString()) || 0,
        true,
      ),
      questionTitle: titleById.get(r.questionId.toString()) || 'A question',
    }));
  }

  /**
   * Delete a question — its author, or an ADMIN moderating.
   * Hard delete (the calendar-notes convention for a member's own
   * content): the question's answers and every vote on them go
   * with it, so nothing orphaned is left behind.
   */
  async deleteQuestion(
    questionId: string,
    requesterId: string,
    requesterRole: string,
  ): Promise<any> {
    const question = await this.findQuestionOr404(questionId);
    if (
      question.authorId.toString() !== requesterId &&
      requesterRole !== Role.ADMIN
    ) {
      throw new ForbiddenException(
        'Only the person who asked this question, or an admin, can delete it.',
      );
    }
    const answers = await this.answerModel
      .find({ questionId: question._id })
      .lean();
    const answerIds = (answers as any[]).map((a) => a._id);
    if (answerIds.length > 0) {
      await this.voteModel.deleteMany({ answerId: { $in: answerIds } });
    }
    await this.answerModel.deleteMany({ questionId: question._id });
    await this.questionModel.deleteOne({ _id: question._id });
    return { success: true, message: 'Question deleted.' };
  }

  /**
   * Delete one answer — its author, or an ADMIN moderating. Its
   * helpful votes go with it. If it carried the accepted mark,
   * the question simply has no accepted answer afterwards.
   */
  async deleteAnswer(
    answerId: string,
    requesterId: string,
    requesterRole: string,
  ): Promise<any> {
    const answer = await this.answerModel
      .findById(new Types.ObjectId(answerId))
      .lean();
    if (!answer) {
      throw new NotFoundException(
        "We couldn't find that answer. It may have been removed.",
      );
    }
    if (
      (answer as any).authorId.toString() !== requesterId &&
      requesterRole !== Role.ADMIN
    ) {
      throw new ForbiddenException(
        'Only the person who wrote this answer, or an admin, can delete it.',
      );
    }
    await this.voteModel.deleteMany({ answerId: (answer as any)._id });
    await this.answerModel.deleteOne({ _id: (answer as any)._id });
    return { success: true, message: 'Answer deleted.' };
  }

  /**
   * The community corpus for Mentorly AI's "Ask the alumni
   * network" (chatbot): recent answers joined with their question
   * and their author's name + role — BOARD CONTENT ONLY. This is
   * the single read the chatbot's community path performs; it
   * touches no profile, message, request, or any other private
   * collection, and it returns nothing about anyone beyond what
   * the board itself shows publicly. Ranking (keyword scoring,
   * accepted first) happens in the chatbot, over these entries.
   */
  async getCommunityCorpus(limit = 300): Promise<any[]> {
    const answers = await this.answerModel
      .find({})
      .sort({ createdAt: -1 })
      .limit(Math.min(Math.max(limit, 1), 500))
      .lean();
    if (answers.length === 0) return [];
    const questionIds = [
      ...new Set((answers as any[]).map((a) => a.questionId.toString())),
    ];
    const questions = await this.questionModel
      .find({ _id: { $in: questionIds.map((id: string) => new Types.ObjectId(id)) } })
      .lean();
    const questionById = new Map(
      (questions as any[]).map((q) => [q._id.toString(), q]),
    );
    const answerIds = (answers as any[]).map((a) => a._id.toString());
    const votes = await this.voteModel
      .find({ answerId: { $in: answerIds.map((id) => new Types.ObjectId(id)) } })
      .lean();
    const helpfulByAnswer = new Map<string, number>();
    for (const v of votes as any[]) {
      const key = v.answerId.toString();
      helpfulByAnswer.set(key, (helpfulByAnswer.get(key) || 0) + 1);
    }
    const authors = await this.authorsById(
      (answers as any[]).map((a) => a.authorId.toString()),
    );
    const entries: any[] = [];
    for (const a of answers as any[]) {
      const question = questionById.get(a.questionId.toString());
      if (!question) continue;
      const author = authors.get(a.authorId.toString());
      entries.push({
        questionId: question._id.toString(),
        questionTitle: question.title,
        questionTags: Array.isArray(question.tags) ? question.tags : [],
        answerId: a._id.toString(),
        answerBody: a.body,
        answerAuthorName: author?.name || 'A member',
        answerAuthorRole: author?.role || a.authorRole,
        accepted: !!a.accepted,
        helpfulCount: helpfulByAnswer.get(a._id.toString()) || 0,
        answerCreatedAt: a.createdAt,
      });
    }
    return entries;
  }
}

export const qaService = new QaService();
