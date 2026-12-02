import { Router } from 'express';
import { asyncHandler } from '../common/async-handler';
import { globalEventBus } from '../common/event-bus';
import { requireAuth } from '../auth/require-auth';
import { validateBody } from '../middleware/validate';
import { validateObjectIdParam } from '../middleware/validate-object-id';
import { qaService } from './qa.service';
import { CreateQuestionDto } from './dto/create-question.dto';
import { CreateAnswerDto } from './dto/create-answer.dto';

export const qaRouter = Router();

// Q&A board (Programme Slice 6, 2026-11-30) — the community
// board: any signed-in member posts a question, any member
// answers, the question's author marks one answer accepted, and
// members vote answers helpful. Good answers become the corpus
// behind Mentorly AI's "Ask the alumni network".
//
// Guards: requireAuth everywhere — which also holds the
// role-pending fence, so a PENDING user (no role chosen yet)
// never reaches the board at all. Beyond that the board is
// deliberately role-open: students, mentors, alumni officers,
// placement officers and admins all post and answer as
// themselves, and the author's role is stored on each row so an
// alumnus answer is distinguishable from a peer's. The finer
// rules — accept is the question author's alone, deletes are
// the author's or an admin's, one helpful vote per member —
// live in qaService, and every author id comes from the auth
// token, never from a body. `/qa/questions/me` and
// `/qa/answers/me` are registered BEFORE `/qa/questions/:id` so
// "me" is never captured as a question id.

qaRouter.get(
  '/qa/questions',
  requireAuth,
  asyncHandler(async (req, res) => {
    const questions = await qaService.listQuestions({
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      tag: typeof req.query.tag === 'string' ? req.query.tag : undefined,
      unanswered: req.query.unanswered === 'true' || req.query.unanswered === '1',
    });
    res.json({ success: true, data: questions });
  }),
);

qaRouter.get(
  '/qa/questions/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const questions = await qaService.listMyQuestions(user.id);
    res.json({ success: true, data: questions });
  }),
);

qaRouter.get(
  '/qa/answers/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const answers = await qaService.listMyAnswers(user.id);
    res.json({ success: true, data: answers });
  }),
);

qaRouter.post(
  '/qa/questions',
  requireAuth,
  validateBody(CreateQuestionDto),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const question = await qaService.createQuestion(user.id, user.role, req.body);
    globalEventBus.emit('dashboard_update', { type: 'QA_QUESTION_POSTED' });
    res.status(201).json({ success: true, data: question });
  }),
);

qaRouter.get(
  '/qa/questions/:id',
  requireAuth,
  validateObjectIdParam('id', 'question'),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const question = await qaService.getQuestion(req.params.id as string, user.id);
    res.json({ success: true, data: question });
  }),
);

qaRouter.post(
  '/qa/questions/:id/answers',
  requireAuth,
  validateObjectIdParam('id', 'question'),
  validateBody(CreateAnswerDto),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const answer = await qaService.createAnswer(
      req.params.id as string,
      user.id,
      user.role,
      req.body,
    );
    globalEventBus.emit('dashboard_update', { type: 'QA_ANSWER_POSTED' });
    res.status(201).json({ success: true, data: answer });
  }),
);

qaRouter.post(
  '/qa/questions/:id/answers/:answerId/accept',
  requireAuth,
  validateObjectIdParam('id', 'question'),
  validateObjectIdParam('answerId', 'answer'),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const question = await qaService.acceptAnswer(
      req.params.id as string,
      req.params.answerId as string,
      user.id,
    );
    res.json({ success: true, data: question });
  }),
);

qaRouter.post(
  '/qa/questions/:id/answers/:answerId/unaccept',
  requireAuth,
  validateObjectIdParam('id', 'question'),
  validateObjectIdParam('answerId', 'answer'),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const question = await qaService.unacceptAnswer(
      req.params.id as string,
      req.params.answerId as string,
      user.id,
    );
    res.json({ success: true, data: question });
  }),
);

qaRouter.post(
  '/qa/answers/:id/helpful',
  requireAuth,
  validateObjectIdParam('id', 'answer'),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const result = await qaService.toggleHelpful(req.params.id as string, user.id);
    res.json({ success: true, data: result });
  }),
);

qaRouter.delete(
  '/qa/questions/:id',
  requireAuth,
  validateObjectIdParam('id', 'question'),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const result = await qaService.deleteQuestion(
      req.params.id as string,
      user.id,
      user.role,
    );
    res.json(result);
  }),
);

qaRouter.delete(
  '/qa/answers/:id',
  requireAuth,
  validateObjectIdParam('id', 'answer'),
  asyncHandler(async (req, res) => {
    const user = (req as any).user;
    const result = await qaService.deleteAnswer(
      req.params.id as string,
      user.id,
      user.role,
    );
    res.json(result);
  }),
);
