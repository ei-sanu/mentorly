'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ThemedRefreshButton } from '@/components/ui/themed-refresh-button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import {
  HelpCircle,
  ArrowLeft,
  CheckCircle2,
  ThumbsUp,
  Trash2,
} from 'lucide-react';
import { qaService, userService } from '@/services/api';
import { useThemedDialogs } from '@/components/ui/themed-alert';
import { useUser } from '@/lib/mock-auth';
import { PageLoader, PageEmptyState } from '@/components/dashboard/page-primitives';

// ─── Question detail (Programme Slice 6, 2026-11-30) ────────────────────
// One question and its answers, from GET /qa/questions/:id. The
// answers arrive in the board's own order — accepted first, then
// helpful count, then time — and the page renders that order as
// served. Every state shown is the read's own: an answer's
// helpful count and the viewer's vote (viewerHasVoted) come from
// the read, and after every action the question is re-read, so
// the page always shows the server's state. The accept control
// renders ONLY when the viewer's backend id (GET /me — never the
// Clerk id) equals the question author's id; the backend enforces
// author-only accept regardless. Deletes (own content, or any
// content for an admin) confirm first through the themed dialog,
// and backend refusal text is surfaced verbatim.

function formatWhen(value: any): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return (
    d.toLocaleString('en-GB', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }) + ' IST'
  );
}

function roleBaseFor(role: string | undefined): string {
  switch (role) {
    case 'MENTOR':
      return '/app/mentor/qa';
    case 'PLACEMENT_OFFICER':
      return '/app/placement-officer/qa';
    case 'ADMIN':
      return '/app/admin/qa';
    default:
      return '/app/student/qa';
  }
}

const ROLE_LABELS: Record<string, string> = {
  STUDENT: 'Student',
  MENTOR: 'Mentor',
  PLACEMENT_OFFICER: 'Placement Officer',
  ADMIN: 'Admin',
  ALUMNI_OFFICER: 'Alumni Officer',
};

function qaRoleBadge(role: string | undefined) {
  return (
    <Badge variant="outline" className="bg-gray-100 text-gray-600 border-gray-200">
      {ROLE_LABELS[role || ''] || 'Member'}
    </Badge>
  );
}

export default function QaQuestionPage() {
  const params = useParams();
  const questionId = String((params as any)?.questionId || '');
  const router = useRouter();
  const { user } = useUser();
  const { showConfirm, dialogs } = useThemedDialogs();

  const [question, setQuestion] = useState<any | null>(null);
  const [answers, setAnswers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [acting, setActing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [answerBody, setAnswerBody] = useState('');
  const [answerError, setAnswerError] = useState<string | null>(null);
  const [posting, setPosting] = useState(false);

  const roleBase = roleBaseFor(user?.role);
  const isAdmin = user?.role === 'ADMIN';

  // The accept control compares BACKEND user ids: useUser().id is
  // the Clerk id, so "is this my question?" is answered from
  // GET /me (the TalkDetailPage pattern), never from the Clerk id.
  const [myBackendId, setMyBackendId] = useState<string>('');
  useEffect(() => {
    let cancelled = false;
    userService
      .getMe()
      .then((me: any) => {
        if (!cancelled && me) setMyBackendId(String(me.id || me._id || ''));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const load = async () => {
    try {
      setLoading(true);
      setError(null);
      const res: any = await qaService.getQuestion(questionId);
      const data = res?.data ?? res;
      setQuestion(data?.question ?? null);
      setAnswers(Array.isArray(data?.answers) ? data.answers : []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load this question. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (questionId) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [questionId]);

  const isQuestionAuthor =
    !!myBackendId && !!question && String(question.author?.id || '') === myBackendId;
  const canDeleteQuestion = isQuestionAuthor || isAdmin;

  const runAction = async (fn: () => Promise<any>) => {
    setActing(true);
    setActionError(null);
    try {
      await fn();
      await load();
    } catch (err: any) {
      setActionError(err?.message || 'That did not go through. Please try again.');
    } finally {
      setActing(false);
    }
  };

  const handlePostAnswer = async () => {
    if (!/\S/.test(answerBody)) {
      return setAnswerError('Write your answer first.');
    }
    if (answerBody.length > 5000) {
      return setAnswerError('The answer can be at most 5000 characters.');
    }
    setAnswerError(null);
    setPosting(true);
    try {
      await qaService.createAnswer(questionId, { body: answerBody.trim() });
      setAnswerBody('');
      await load();
    } catch (err: any) {
      setAnswerError(err?.message || 'Failed to post your answer. Please try again.');
    } finally {
      setPosting(false);
    }
  };

  const handleDeleteQuestion = async () => {
    const ok = await showConfirm({
      title: 'Delete this question?',
      message: 'The question and all of its answers will be removed from the board. This cannot be undone.',
      confirmLabel: 'Delete',
    });
    if (!ok) return;
    setActing(true);
    try {
      await qaService.deleteQuestion(questionId);
      router.push(roleBase);
    } catch (err: any) {
      setActionError(err?.message || 'Failed to delete the question. Please try again.');
      setActing(false);
    }
  };

  const handleDeleteAnswer = async (answerId: string) => {
    const ok = await showConfirm({
      title: 'Delete this answer?',
      message: 'The answer will be removed from the board. This cannot be undone.',
      confirmLabel: 'Delete',
    });
    if (!ok) return;
    await runAction(() => qaService.deleteAnswer(answerId));
  };

  if (loading) return <PageLoader message="Loading the question…" />;

  if (error || !question) {
    return (
      <Card className="flex flex-col items-center justify-center py-12 text-center">
        <p className="text-red-500 mb-4">{error || 'This question could not be found.'}</p>
        <Link href={roleBase}>
          <Button variant="outline">Back to the board</Button>
        </Link>
      </Card>
    );
  }

  return (
    <div className="space-y-6 pb-10">
      {dialogs}
      <div>
        <Link href={roleBase} className="inline-flex items-center text-sm text-neutral-500 hover:text-neutral-800">
          <ArrowLeft className="h-4 w-4 mr-1.5" /> Q&A Board
        </Link>
      </div>

      <Card>
        <CardHeader className="space-y-3">
          <div className="flex items-start justify-between gap-3">
            <CardTitle className="text-xl leading-snug">{question.title}</CardTitle>
            {canDeleteQuestion && (
              <Button
                variant="ghost"
                size="sm"
                className="rounded-xl text-red-500 hover:text-red-600 shrink-0"
                disabled={acting}
                onClick={handleDeleteQuestion}
              >
                <Trash2 className="h-4 w-4 mr-1.5" /> Delete
              </Button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm text-neutral-500">
            <span>{question.author?.name || 'A member'}</span>
            {qaRoleBadge(question.author?.role)}
            <span>·</span>
            <span>{formatWhen(question.createdAt)}</span>
            {Array.isArray(question.tags) &&
              question.tags.map((t: string) => (
                <Badge key={t} variant="outline" className="bg-white text-neutral-500 border-neutral-200">
                  {t}
                </Badge>
              ))}
          </div>
        </CardHeader>
        <CardContent>
          <p className="whitespace-pre-wrap text-neutral-700 leading-relaxed">{question.body}</p>
        </CardContent>
      </Card>

      {actionError && <p className="text-sm text-red-500">{actionError}</p>}

      <div className="space-y-3">
        <h2 className="text-base font-semibold text-neutral-900">
          {answers.length === 0
            ? 'No answers yet'
            : `${answers.length} answer${answers.length === 1 ? '' : 's'}`}
        </h2>

        {answers.length === 0 ? (
          <Card>
            <PageEmptyState message="No answers yet — be the first to answer." />
          </Card>
        ) : (
          answers.map((a) => {
            const mine = !!myBackendId && String(a.author?.id || '') === myBackendId;
            return (
              <Card key={a.id} className={a.accepted ? 'border-emerald-200' : undefined}>
                <CardContent className="py-4 space-y-3">
                  <div className="flex flex-wrap items-center gap-2 text-sm text-neutral-500">
                    <span className="text-neutral-800 font-medium">{a.author?.name || 'A member'}</span>
                    {qaRoleBadge(a.author?.role)}
                    {a.accepted && (
                      <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200">
                        <CheckCircle2 className="h-3 w-3 mr-1" />
                        Accepted answer
                      </Badge>
                    )}
                    <span>·</span>
                    <span>{formatWhen(a.createdAt)}</span>
                  </div>
                  <p className="whitespace-pre-wrap text-neutral-700 leading-relaxed">{a.body}</p>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      size="sm"
                      variant={a.viewerHasVoted ? 'default' : 'outline'}
                      className="rounded-full"
                      disabled={acting}
                      onClick={() => runAction(() => qaService.toggleHelpful(a.id))}
                    >
                      <ThumbsUp className="h-3.5 w-3.5 mr-1.5" />
                      Helpful · {Number(a.helpfulCount || 0)}
                    </Button>
                    {isQuestionAuthor &&
                      (a.accepted ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="rounded-full"
                          disabled={acting}
                          onClick={() => runAction(() => qaService.unacceptAnswer(questionId, a.id))}
                        >
                          Remove accepted mark
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          className="rounded-full"
                          disabled={acting}
                          onClick={() => runAction(() => qaService.acceptAnswer(questionId, a.id))}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" />
                          Mark as accepted
                        </Button>
                      ))}
                    {(mine || isAdmin) && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="rounded-full text-red-500 hover:text-red-600"
                        disabled={acting}
                        onClick={() => handleDeleteAnswer(a.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5 mr-1.5" /> Delete
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Your answer</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <Textarea
            value={answerBody}
            onChange={(e) => setAnswerBody(e.target.value)}
            placeholder="Share what you know — the person who asked can mark one answer as accepted."
            rows={5}
            maxLength={5100}
            className="rounded-xl"
          />
          <p className="text-xs text-neutral-400">{answerBody.length}/5000</p>
          {answerError && <p className="text-sm text-red-500">{answerError}</p>}
          <Button
            onClick={handlePostAnswer}
            disabled={posting}
            className="rounded-xl bg-neutral-900 text-white hover:bg-neutral-800"
          >
            {posting ? 'Posting…' : 'Post answer'}
          </Button>
        </CardContent>
      </Card>

      <div className="flex items-center gap-2 text-sm text-neutral-400">
        <HelpCircle className="h-4 w-4" />
        <span>Answers are public on the board — Mentorly AI can quote them, with your name and role, when someone asks the alumni network.</span>
        <ThemedRefreshButton onClick={load} refreshing={loading} className="ml-auto" />
      </div>
    </div>
  );
}
