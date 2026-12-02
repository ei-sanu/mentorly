'use client';

import { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ThemedRefreshButton } from '@/components/ui/themed-refresh-button';
import { Badge } from '@/components/ui/badge';
import {
  Briefcase,
  MapPin,
  Clock,
  CheckCircle2,
  AlertCircle,
  FileText,
} from 'lucide-react';
import { studentPlacementsService } from '@/services/api';
import { useThemedDialogs } from '@/components/ui/themed-alert';
import { PageHeader, PageLoader, PageEmptyState } from '@/components/dashboard/page-primitives';

// ─── Student Placements (Programme Slice 1, 2026-11-30) ─────────────────
// The student side of the placement loop. Until this page existed,
// placement officers could post opportunities and manage
// applications, but a student had no way to apply at all. The
// opportunities listed here are the ACTIVE ones from
// GET /students/me/opportunities; applying goes through
// POST /students/me/opportunities/:id/apply; and the "Applied"
// state on every card comes from GET /students/me/applications —
// the server's own record — never from a local flag, so it is
// still correct after a reload, on the other frontend, and after
// applying through Mentorly AI chat instead.

const STATUS_COLORS: Record<string, string> = {
  APPLIED: 'bg-blue-50 text-blue-700 border-blue-200',
  SHORTLISTED: 'bg-amber-50 text-amber-700 border-amber-200',
  INTERVIEW_SCHEDULED: 'bg-purple-50 text-purple-700 border-purple-200',
  OFFERED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  REJECTED: 'bg-red-50 text-red-700 border-red-200',
  PLACED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
};

const TYPE_LABELS: Record<string, string> = {
  FULL_TIME: 'Full-time',
  INTERNSHIP: 'Internship',
  CO_OP: 'Co-op',
  HACKATHON: 'Hackathon',
  REFERRAL: 'Referral',
};

/** "INTERVIEW_SCHEDULED" → "Interview Scheduled" — the platform's terms. */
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

export default function StudentPlacements() {
  const [opportunities, setOpportunities] = useState<any[]>([]);
  const [applications, setApplications] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [applyError, setApplyError] = useState<string | null>(null);
  const { showConfirm, dialogs } = useThemedDialogs();

  const load = async () => {
    try {
      setLoading(true);
      setError(null);
      const [opps, apps] = await Promise.all([
        studentPlacementsService.getOpportunities(),
        studentPlacementsService.getMyApplications(),
      ]);
      setOpportunities(asArray(opps));
      setApplications(asArray(apps));
    } catch (err: any) {
      setError(err?.message || 'Failed to load placements. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  // The applied state is derived from the my-applications read —
  // the single source of truth for "already applied".
  const applicationByOpportunity = new Map<string, any>(
    applications.map((a) => [String(a.opportunityId), a]),
  );

  const handleApply = async (opp: any) => {
    const summary = [
      `${opp.title} at ${opp.company}`,
      TYPE_LABELS[opp.type] || opp.type,
      opp.location || null,
      opp.applyBy ? `Apply by ${new Date(opp.applyBy).toLocaleDateString()}` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    const confirmed = await showConfirm({
      title: `Apply to ${opp.title}?`,
      message: `${summary}. Your application will be sent to the placement officer who posted this opportunity, and you can track its status here.`,
      confirmLabel: 'Apply',
    });
    if (!confirmed) return;

    setApplyingId(String(opp.id));
    setApplyError(null);
    try {
      await studentPlacementsService.apply(String(opp.id));
      // Re-read my applications so the card's applied state comes
      // from the server's record, exactly like a fresh page load.
      const apps = await studentPlacementsService.getMyApplications();
      setApplications(asArray(apps));
    } catch (err: any) {
      // The backend's own human message (e.g. the duplicate refusal);
      // raw technical text is already sanitized by apiFetch.
      setApplyError(err?.message || 'Could not submit your application. Please try again.');
    } finally {
      setApplyingId(null);
    }
  };

  return (
    <div className="space-y-8 pb-10">
      {dialogs}
      <PageHeader
        title="Placements"
        description="Opportunities posted by the placement team — apply here and track every application."
        icon={Briefcase}
        actions={
          <ThemedRefreshButton onClick={load} refreshing={loading} />
        }
      />

      {applyError && (
        <div
          className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
          role="alert"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{applyError}</span>
        </div>
      )}

      {error ? (
        <Card className="flex flex-col items-center justify-center py-12 text-center">
          <p className="text-red-500 mb-4">{error}</p>
          <Button onClick={load} variant="outline">
            Retry
          </Button>
        </Card>
      ) : loading ? (
        <PageLoader message="Loading placements…" />
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Open opportunities</CardTitle>
              <CardDescription>
                {opportunities.length} open right now
              </CardDescription>
            </CardHeader>
            <CardContent>
              {opportunities.length === 0 ? (
                <PageEmptyState message="No open opportunities right now — check back soon." />
              ) : (
                <div className="space-y-3">
                  {opportunities.map((opp) => {
                    const existing = applicationByOpportunity.get(String(opp.id));
                    return (
                      <div
                        key={opp.id}
                        className="flex flex-col gap-3 p-4 border border-gray-100 rounded-xl sm:flex-row sm:items-start"
                      >
                        <div className="flex-1 min-w-0 space-y-1.5">
                          <p className="text-sm font-semibold text-neutral-900">
                            {opp.title}
                            <span className="font-normal text-neutral-500">
                              {' '}
                              at {opp.company}
                            </span>
                          </p>
                          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-500">
                            <span className="flex items-center gap-1">
                              <Briefcase className="h-3 w-3" />
                              {TYPE_LABELS[opp.type] || opp.type}
                            </span>
                            {opp.location && (
                              <span className="flex items-center gap-1">
                                <MapPin className="h-3 w-3" />
                                {opp.location}
                              </span>
                            )}
                            {opp.applyBy && (
                              <span className="flex items-center gap-1">
                                <Clock className="h-3 w-3" />
                                Apply by {new Date(opp.applyBy).toLocaleDateString()}
                              </span>
                            )}
                          </p>
                          {opp.description && (
                            <p className="text-sm text-neutral-600 line-clamp-2">
                              {opp.description}
                            </p>
                          )}
                        </div>
                        <div className="shrink-0">
                          {existing ? (
                            <Badge
                              variant="outline"
                              className={STATUS_COLORS[existing.status] || 'bg-gray-50'}
                            >
                              <CheckCircle2 className="h-3 w-3 mr-1" />
                              {existing.status === 'APPLIED'
                                ? 'Applied'
                                : statusLabel(existing.status)}
                            </Badge>
                          ) : (
                            <Button
                              size="sm"
                              className="rounded-full bg-neutral-900 px-5 text-white hover:bg-neutral-800"
                              onClick={() => handleApply(opp)}
                              disabled={applyingId === String(opp.id)}
                            >
                              {applyingId === String(opp.id) ? 'Applying…' : 'Apply'}
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FileText className="h-5 w-5" /> My applications
              </CardTitle>
              <CardDescription>{applications.length} total</CardDescription>
            </CardHeader>
            <CardContent>
              {applications.length === 0 ? (
                <PageEmptyState message="You haven't applied to any opportunities yet." />
              ) : (
                <div className="space-y-2">
                  {applications.map((a) => {
                    const opp = a.opportunity || {};
                    return (
                      <div
                        key={a.id}
                        className="flex items-center gap-3 p-3 border border-gray-100 rounded-xl"
                      >
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-semibold truncate">
                            {opp.title || 'Opportunity'}
                            <span className="font-normal text-neutral-500">
                              {' '}
                              at {opp.company || '—'}
                            </span>
                          </p>
                          <p className="text-xs text-neutral-500">
                            Applied {a.createdAt ? new Date(a.createdAt).toLocaleDateString() : ''}
                            {a.interviewDate
                              ? ` · Interview ${new Date(a.interviewDate).toLocaleDateString()}`
                              : ''}
                          </p>
                        </div>
                        <Badge
                          variant="outline"
                          className={STATUS_COLORS[a.status] || 'bg-gray-50'}
                        >
                          {statusLabel(a.status)}
                        </Badge>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
