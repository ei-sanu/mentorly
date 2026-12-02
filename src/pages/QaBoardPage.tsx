'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ThemedRefreshButton } from '@/components/ui/themed-refresh-button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  HelpCircle,
  Plus,
  Search,
  CheckCircle2,
  MessageCircleQuestion,
  ChevronRight,
  ListChecks,
} from 'lucide-react';
import { qaService } from '@/services/api';
import { useUser } from '@/lib/mock-auth';
import { PageHeader, PageLoader, PageEmptyState } from '@/components/dashboard/page-primitives';

// ─── Q&A Board (Programme Slice 6, 2026-11-30) ───────────────────────────
// The community's shared knowledge: questions any signed-in member
// posts, answered by anyone, with one accepted answer per question
// and helpful votes on answers. The list comes from
// GET /qa/questions — the search box, the tag chips, and the
// unanswered toggle are all parameters of that real read (the
// backend searches title, body, and tags), never a local filter
// over a partial list. Tag chips are built from the tags actually
// present on loaded questions. Authors are shown by name + role
// only — that is all the payload carries.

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

function QaQuestionCard({ q, roleBase }: { q: any; roleBase: string }) {
  return (
    <Link href={`${roleBase}/${q.id}`} className="block">
      <Card className="transition-colors hover:bg-neutral-50">
        <CardContent className="py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1.5">
              <p className="font-medium text-neutral-900 leading-snug">{q.title}</p>
              <div className="flex flex-wrap items-center gap-2 text-sm text-neutral-500">
                <span>{q.author?.name || 'A member'}</span>
                {qaRoleBadge(q.author?.role)}
                <span>·</span>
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
              {Array.isArray(q.tags) && q.tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {q.tags.map((t: string) => (
                    <Badge key={t} variant="outline" className="bg-white text-neutral-500 border-neutral-200">
                      {t}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
            <ChevronRight className="h-4 w-4 shrink-0 text-neutral-300 mt-1" />
          </div>
        </CardContent>
      </Card>
    </Link>
  );
}

export default function QaBoardPage() {
  const { user } = useUser();
  const roleBase = roleBaseFor(user?.role);

  const [questions, setQuestions] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [tag, setTag] = useState<string>('');
  const [unanswered, setUnanswered] = useState(false);
  const [knownTags, setKnownTags] = useState<string[]>([]);
  const firstLoad = useRef(true);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);

  const load = async () => {
    try {
      setLoading(true);
      setError(null);
      const res: any = await qaService.listQuestions({
        search: debouncedSearch || undefined,
        tag: tag || undefined,
        unanswered: unanswered || undefined,
      });
      const rows = asArray(res);
      setQuestions(rows);
      // The chip row grows from the tags really present on loaded
      // questions — it never invents a tag nobody has used.
      setKnownTags((prev) => {
        const merged = new Set(prev);
        for (const q of rows) {
          for (const t of Array.isArray(q?.tags) ? q.tags : []) merged.add(t);
        }
        return [...merged].sort().slice(0, 16);
      });
    } catch (err: any) {
      setError(err?.message || 'Failed to load the board. Please try again.');
    } finally {
      setLoading(false);
      firstLoad.current = false;
    }
  };

  useEffect(() => {
    if (user) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.role, debouncedSearch, tag, unanswered]);

  const filtersActive = !!debouncedSearch || !!tag || unanswered;

  return (
    <div className="space-y-6 pb-10">
      <PageHeader
        title="Q&A Board"
        description="Questions from the community, answered by the community — ask anything, and mark the answer that helped as accepted."
        icon={HelpCircle}
        actions={
          <div className="flex items-center gap-2">
            <Link href={`${roleBase}/mine`}>
              <Button variant="outline" size="sm" className="rounded-xl">
                <ListChecks className="h-4 w-4 mr-2" /> My Q&A
              </Button>
            </Link>
            <Link href={`${roleBase}/ask`}>
              <Button size="sm" className="rounded-xl bg-neutral-900 text-white hover:bg-neutral-800">
                <Plus className="h-4 w-4 mr-2" /> Ask a question
              </Button>
            </Link>
            <ThemedRefreshButton onClick={load} refreshing={loading} />
          </div>
        }
      />

      <div className="flex flex-col gap-3">
        <div className="relative max-w-xl">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search questions, answers' topics, tags…"
            className="pl-9 rounded-xl"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant={unanswered ? 'default' : 'outline'}
            className="rounded-full"
            onClick={() => setUnanswered((v) => !v)}
          >
            <MessageCircleQuestion className="h-3.5 w-3.5 mr-1.5" />
            Unanswered only
          </Button>
          {knownTags.map((t) => (
            <Button
              key={t}
              size="sm"
              variant={tag === t ? 'default' : 'outline'}
              className="rounded-full"
              onClick={() => setTag(tag === t ? '' : t)}
            >
              {t}
            </Button>
          ))}
          {filtersActive && (
            <Button
              size="sm"
              variant="ghost"
              className="rounded-full text-neutral-500"
              onClick={() => {
                setSearch('');
                setTag('');
                setUnanswered(false);
              }}
            >
              Clear filters
            </Button>
          )}
        </div>
      </div>

      {error ? (
        <Card className="flex flex-col items-center justify-center py-12 text-center">
          <p className="text-red-500 mb-4">{error}</p>
          <Button onClick={load} variant="outline">
            Retry
          </Button>
        </Card>
      ) : loading && firstLoad.current ? (
        <PageLoader message="Loading the board…" />
      ) : questions.length === 0 ? (
        <Card>
          <PageEmptyState
            message={
              filtersActive
                ? 'No questions match — try a different search, or clear the filters.'
                : 'No questions yet — ask the first one.'
            }
          />
        </Card>
      ) : (
        <div className="space-y-3">
          {questions.map((q) => (
            <QaQuestionCard key={q.id} q={q} roleBase={roleBase} />
          ))}
        </div>
      )}
    </div>
  );
}
