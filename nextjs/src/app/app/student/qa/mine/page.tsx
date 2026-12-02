'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ThemedRefreshButton } from '@/components/ui/themed-refresh-button';
import { Badge } from '@/components/ui/badge';
import {
  HelpCircle,
  Plus,
  CheckCircle2,
  ThumbsUp,
  ChevronRight,
} from 'lucide-react';
import { qaService } from '@/services/api';
import { useUser } from '@/lib/mock-auth';
import { PageHeader, PageLoader, PageEmptyState } from '@/components/dashboard/page-primitives';

// ─── My Q&A (Programme Slice 6, 2026-11-30) ─────────────────────────────
// The requester's own board footprint, from GET /qa/questions/me
// and GET /qa/answers/me — the same reads the chatbot's "my
// questions" uses. Counts, accepted marks, and helpful counts are
// the reads' own numbers; empty sections say so honestly.

function asArray(res: any): any[] {
  if (Array.isArray(res)) return res;
  if (Array.isArray(res?.data)) return res.data;
  return [];
}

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

export default function QaMyPage() {
  const { user } = useUser();
  const roleBase = roleBaseFor(user?.role);

  const [myQuestions, setMyQuestions] = useState<any[]>([]);
  const [myAnswers, setMyAnswers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      setLoading(true);
      setError(null);
      const [qs, as] = await Promise.all([qaService.myQuestions(), qaService.myAnswers()]);
      setMyQuestions(asArray(qs));
      setMyAnswers(asArray(as));
    } catch (err: any) {
      setError(err?.message || 'Failed to load your Q&A. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (user) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.role]);

  return (
    <div className="space-y-6 pb-10">
      <PageHeader
        title="My Q&A"
        description="The questions you've asked on the board, and the answers you've given."
        icon={HelpCircle}
        actions={
          <div className="flex items-center gap-2">
            <Link href={`${roleBase}/ask`}>
              <Button size="sm" className="rounded-xl bg-neutral-900 text-white hover:bg-neutral-800">
                <Plus className="h-4 w-4 mr-2" /> Ask a question
              </Button>
            </Link>
            <ThemedRefreshButton onClick={load} refreshing={loading} />
          </div>
        }
      />

      {error ? (
        <Card className="flex flex-col items-center justify-center py-12 text-center">
          <p className="text-red-500 mb-4">{error}</p>
          <Button onClick={load} variant="outline">
            Retry
          </Button>
        </Card>
      ) : loading ? (
        <PageLoader message="Loading your Q&A…" />
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>My questions</CardTitle>
              <CardDescription>
                {myQuestions.length} question{myQuestions.length === 1 ? '' : 's'} you've posted
              </CardDescription>
            </CardHeader>
            <CardContent>
              {myQuestions.length === 0 ? (
                <PageEmptyState message="You haven't asked any questions yet — use “Ask a question” to post the first one." />
              ) : (
                <div className="space-y-3">
                  {myQuestions.map((q) => (
                    <Link key={q.id} href={`${roleBase}/${q.id}`} className="block">
                      <div className="flex items-start justify-between gap-3 rounded-xl border border-neutral-200 px-4 py-3 transition-colors hover:bg-neutral-50">
                        <div className="min-w-0 space-y-1">
                          <p className="font-medium text-neutral-900 leading-snug">{q.title}</p>
                          <div className="flex flex-wrap items-center gap-2 text-sm text-neutral-500">
                            <span>
                              {Number(q.answerCount || 0) === 0
                                ? 'No answers yet'
                                : `${q.answerCount} answer${q.answerCount === 1 ? '' : 's'}`}
                            </span>
                            {q.hasAcceptedAnswer && (
                              <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200">
                                <CheckCircle2 className="h-3 w-3 mr-1" />
                                Accepted answer
                              </Badge>
                            )}
                            <span>·</span>
                            <span>{formatWhen(q.createdAt)}</span>
                          </div>
                        </div>
                        <ChevronRight className="h-4 w-4 shrink-0 text-neutral-300 mt-1" />
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>My answers</CardTitle>
              <CardDescription>
                {myAnswers.length} answer{myAnswers.length === 1 ? '' : 's'} you've given
              </CardDescription>
            </CardHeader>
            <CardContent>
              {myAnswers.length === 0 ? (
                <PageEmptyState message="You haven't answered any questions yet — open the board and share what you know." />
              ) : (
                <div className="space-y-3">
                  {myAnswers.map((a) => (
                    <Link key={a.id} href={`${roleBase}/${a.questionId}`} className="block">
                      <div className="rounded-xl border border-neutral-200 px-4 py-3 transition-colors hover:bg-neutral-50 space-y-1.5">
                        <p className="text-sm text-neutral-500">
                          On: <span className="text-neutral-800 font-medium">{a.questionTitle}</span>
                        </p>
                        <p className="text-neutral-700 leading-relaxed line-clamp-2">{a.body}</p>
                        <div className="flex flex-wrap items-center gap-2 text-sm text-neutral-500">
                          {a.accepted && (
                            <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200">
                              <CheckCircle2 className="h-3 w-3 mr-1" />
                              Accepted answer
                            </Badge>
                          )}
                          <span className="inline-flex items-center">
                            <ThumbsUp className="h-3.5 w-3.5 mr-1" />
                            {Number(a.helpfulCount || 0)} helpful
                          </span>
                          <span>·</span>
                          <span>{formatWhen(a.createdAt)}</span>
                        </div>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
