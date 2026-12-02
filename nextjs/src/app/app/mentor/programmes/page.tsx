'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ThemedRefreshButton } from '@/components/ui/themed-refresh-button';
import { Badge } from '@/components/ui/badge';
import {
  Layers,
  CalendarDays,
  Users,
  CheckCircle2,
  ChevronRight,
} from 'lucide-react';
import { programmesService } from '@/services/api';
import { useUser } from '@/lib/mock-auth';
import { PageHeader, PageLoader, PageEmptyState } from '@/components/dashboard/page-primitives';

// ─── Programmes (Programme Slice 4, 2026-11-30) ─────────────────────────
// Themed cohorts run by the placement cell / admins — a start,
// shared milestones, and an end — that students join as
// participants and mentors join as programme mentors. The list
// comes from GET /programmes; "My programmes" from
// GET /programmes/me. The Joined badge on every card is derived
// from the my-programmes read — the server's own record — never
// from a local flag, so it is still correct after a reload, on
// the other frontend, and after joining through Mentorly AI chat.

const STATUS_COLORS: Record<string, string> = {
  UPCOMING: 'bg-blue-50 text-blue-700 border-blue-200',
  ACTIVE: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  CLOSED: 'bg-gray-100 text-gray-600 border-gray-200',
};

function statusLabel(status: string | undefined): string {
  return String(status || '')
    .toLowerCase()
    .split('_')
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');
}

function asArray(res: any): any[] {
  if (Array.isArray(res)) return res;
  if (Array.isArray(res?.data)) return res.data;
  return [];
}

function formatDate(value: any): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export default function ProgrammesPage() {
  const { user } = useUser();
  const [programmes, setProgrammes] = useState<any[]>([]);
  const [mine, setMine] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const roleBase = user?.role === 'MENTOR' ? '/app/mentor/programmes' : '/app/student/programmes';

  const load = async () => {
    try {
      setLoading(true);
      setError(null);
      const [all, my] = await Promise.all([
        programmesService.list(),
        programmesService.getMyProgrammes(),
      ]);
      setProgrammes(asArray(all));
      setMine(asArray(my));
    } catch (err: any) {
      setError(err?.message || 'Failed to load programmes. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  // The joined state is derived from the my-programmes read —
  // the single source of truth for "already joined".
  const myByProgramme = new Map<string, any>(
    mine.map((p) => [String(p.id), p]),
  );

  const renderCard = (p: any) => {
    const joined = myByProgramme.get(String(p.id));
    const counts = p.memberCounts || { students: 0, mentors: 0 };
    return (
      <Link
        key={p.id}
        href={`${roleBase}/${p.id}`}
        className="block rounded-xl border border-gray-100 p-4 transition-colors hover:bg-neutral-50"
      >
        <div className="flex items-start gap-3">
          <div className="flex-1 min-w-0 space-y-1.5">
            <p className="text-sm font-semibold text-neutral-900">
              {p.title}
              {p.theme && (
                <span className="font-normal text-neutral-500"> · {p.theme}</span>
              )}
            </p>
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-500">
              <span className="flex items-center gap-1">
                <CalendarDays className="h-3 w-3" />
                {formatDate(p.startDate)} – {formatDate(p.endDate)}
              </span>
              <span className="flex items-center gap-1">
                <Users className="h-3 w-3" />
                {counts.students} students · {counts.mentors} mentors
              </span>
            </p>
            {p.description && (
              <p className="text-sm text-neutral-600 line-clamp-2">{p.description}</p>
            )}
          </div>
          <div className="flex shrink-0 flex-col items-end gap-2">
            <Badge variant="outline" className={STATUS_COLORS[p.status] || 'bg-gray-50'}>
              {statusLabel(p.status)}
            </Badge>
            {joined && (
              <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200">
                <CheckCircle2 className="h-3 w-3 mr-1" />
                Joined as {joined.myRole === 'MENTOR' ? 'mentor' : 'student'}
              </Badge>
            )}
            <ChevronRight className="h-4 w-4 text-neutral-300" />
          </div>
        </div>
      </Link>
    );
  };

  return (
    <div className="space-y-8 pb-10">
      <PageHeader
        title="Programmes"
        description="Themed cohorts run by the placement team — join one and learn alongside its mentors and milestones."
        icon={Layers}
        actions={
          <ThemedRefreshButton onClick={load} refreshing={loading} />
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
        <PageLoader message="Loading programmes…" />
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>My programmes</CardTitle>
              <CardDescription>{mine.length} joined</CardDescription>
            </CardHeader>
            <CardContent>
              {mine.length === 0 ? (
                <PageEmptyState message="You haven't joined a programme yet — pick one from the list below." />
              ) : (
                <div className="space-y-3">{mine.map(renderCard)}</div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>All programmes</CardTitle>
              <CardDescription>{programmes.length} on Mentorly</CardDescription>
            </CardHeader>
            <CardContent>
              {programmes.length === 0 ? (
                <PageEmptyState message="No programmes yet — the placement team hasn't created one. Check back soon." />
              ) : (
                <div className="space-y-3">{programmes.map(renderCard)}</div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
