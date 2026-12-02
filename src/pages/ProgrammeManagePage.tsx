'use client';

import { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ThemedRefreshButton } from '@/components/ui/themed-refresh-button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  Layers,
  CalendarDays,
  Users,
  AlertCircle,
  Plus,
  Trash2,
  Milestone,
} from 'lucide-react';
import { programmesService } from '@/services/api';
import { useThemedDialogs } from '@/components/ui/themed-alert';
import { PageHeader, PageLoader, PageEmptyState } from '@/components/dashboard/page-primitives';

// ─── Programme management (Programme Slice 4, 2026-11-30) ──────────────
// The organiser surface for placement officers and admins:
// create programmes, change their status, manage the shared
// milestones, and read the member lists — all through the same
// endpoints the backend's programmes.routes.ts exposes, with the
// backend staying the authority (only the programme's organiser
// or an admin can manage it; the service refuses anyone else and
// this page shows that message). The create form's client checks
// mirror CreateProgrammeDto exactly (title required, max 120;
// theme max 80; description max 2000; both dates required; the
// end date on or after the start date) so a form error and a
// backend error never disagree.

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

function toDateInput(value: any): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

const inputClass =
  'flex h-10 w-full rounded-xl border border-neutral-200 bg-white px-3 py-2 text-sm text-neutral-900 focus:outline-none focus:ring-2 focus:ring-neutral-900/10';

export default function ProgrammeManagePage() {
  const [programmes, setProgrammes] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { showConfirm, dialogs } = useThemedDialogs();

  // Create form
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ title: '', theme: '', description: '', startDate: '', endDate: '' });
  const [formError, setFormError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  // Selected programme (detail read drives milestones + members)
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<any | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [statusDraft, setStatusDraft] = useState('');
  const [savingStatus, setSavingStatus] = useState(false);
  const [milestoneForm, setMilestoneForm] = useState({ title: '', dueDate: '' });
  const [milestoneError, setMilestoneError] = useState<string | null>(null);
  const [addingMilestone, setAddingMilestone] = useState(false);

  const load = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await programmesService.getOrganised();
      setProgrammes(asArray(res));
    } catch (err: any) {
      setError(err?.message || 'Failed to load programmes. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const loadDetail = async (id: string) => {
    try {
      setDetailLoading(true);
      setDetailError(null);
      const res: any = await programmesService.get(id);
      const data = res?.data ?? res;
      setDetail(data);
      setStatusDraft(data?.status || '');
    } catch (err: any) {
      setDetailError(err?.message || 'Failed to load this programme.');
    } finally {
      setDetailLoading(false);
    }
  };

  const selectProgramme = (id: string) => {
    setSelectedId(id);
    setMilestoneForm({ title: '', dueDate: '' });
    setMilestoneError(null);
    loadDetail(id);
  };

  const handleCreate = async () => {
    // Client checks mirror CreateProgrammeDto exactly.
    const title = form.title.trim();
    if (!title) return setFormError('A title is required.');
    if (title.length > 120) return setFormError('The title can be at most 120 characters.');
    if (form.theme.trim().length > 80) return setFormError('The theme can be at most 80 characters.');
    if (form.description.trim().length > 2000)
      return setFormError('The description can be at most 2000 characters.');
    if (!form.startDate) return setFormError('A start date is required.');
    if (!form.endDate) return setFormError('An end date is required.');
    if (new Date(form.endDate).getTime() < new Date(form.startDate).getTime())
      return setFormError('The end date must be on or after the start date.');
    setFormError(null);
    setCreating(true);
    try {
      const body: any = { title, startDate: form.startDate, endDate: form.endDate };
      if (form.theme.trim()) body.theme = form.theme.trim();
      if (form.description.trim()) body.description = form.description.trim();
      const res: any = await programmesService.create(body);
      const created = res?.data ?? res;
      setForm({ title: '', theme: '', description: '', startDate: '', endDate: '' });
      setShowForm(false);
      await load();
      if (created?.id) selectProgramme(String(created.id));
    } catch (err: any) {
      setFormError(err?.message || 'Could not create the programme. Please try again.');
    } finally {
      setCreating(false);
    }
  };

  const handleStatusSave = async () => {
    if (!detail || !statusDraft || statusDraft === detail.status) return;
    setSavingStatus(true);
    setDetailError(null);
    try {
      await programmesService.update(detail.id, { status: statusDraft });
      await load();
      await loadDetail(detail.id);
    } catch (err: any) {
      setDetailError(err?.message || 'Could not update the status.');
    } finally {
      setSavingStatus(false);
    }
  };

  const handleAddMilestone = async () => {
    if (!detail) return;
    const title = milestoneForm.title.trim();
    if (!title) return setMilestoneError('A milestone title is required.');
    if (title.length > 120) return setMilestoneError('The title can be at most 120 characters.');
    if (!milestoneForm.dueDate) return setMilestoneError('A due date is required.');
    setMilestoneError(null);
    setAddingMilestone(true);
    try {
      await programmesService.addMilestone(detail.id, { title, dueDate: milestoneForm.dueDate });
      setMilestoneForm({ title: '', dueDate: '' });
      await loadDetail(detail.id);
    } catch (err: any) {
      setMilestoneError(err?.message || 'Could not add the milestone.');
    } finally {
      setAddingMilestone(false);
    }
  };

  const handleRemoveMilestone = async (m: any) => {
    if (!detail) return;
    const confirmed = await showConfirm({
      title: `Remove "${m.title}"?`,
      message: 'This milestone will be removed from the programme for everyone.',
      confirmLabel: 'Remove milestone',
    });
    if (!confirmed) return;
    try {
      await programmesService.removeMilestone(detail.id, m.id);
      await loadDetail(detail.id);
    } catch (err: any) {
      setDetailError(err?.message || 'Could not remove the milestone.');
    }
  };

  const milestones: any[] = Array.isArray(detail?.milestones) ? detail.milestones : [];
  const mentors: any[] = Array.isArray(detail?.mentors) ? detail.mentors : [];
  const students: any[] = Array.isArray(detail?.students) ? detail.students : [];

  return (
    <div className="space-y-8 pb-10">
      {dialogs}
      <PageHeader
        title="Programmes"
        description="Create and run themed cohorts — milestones, members, and mentorship in one place."
        icon={Layers}
        actions={
          <div className="flex items-center gap-2">
            <ThemedRefreshButton onClick={load} refreshing={loading} />
            <Button
              size="sm"
              className="rounded-full bg-neutral-900 px-4 text-white hover:bg-neutral-800"
              onClick={() => setShowForm((v) => !v)}
            >
              <Plus className="h-4 w-4 mr-1" /> New programme
            </Button>
          </div>
        }
      />

      {showForm && (
        <Card>
          <CardHeader>
            <CardTitle>Create a programme</CardTitle>
            <CardDescription>
              Students join as participants and mentors join as programme mentors while it is
              upcoming or active.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {formError && (
              <div
                className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
                role="alert"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-neutral-800" htmlFor="programme-title">
                Title
              </label>
              <Input
                id="programme-title"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="e.g. Placement Season Cohort"
                maxLength={140}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-neutral-800" htmlFor="programme-theme">
                Theme / focus <span className="font-normal text-neutral-400">(optional)</span>
              </label>
              <Input
                id="programme-theme"
                value={form.theme}
                onChange={(e) => setForm({ ...form, theme: e.target.value })}
                placeholder="e.g. Placements, Research, Product"
                maxLength={100}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-neutral-800" htmlFor="programme-description">
                Description <span className="font-normal text-neutral-400">(optional)</span>
              </label>
              <textarea
                id="programme-description"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="What is this programme about, and who is it for?"
                rows={4}
                className={inputClass + ' h-auto'}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-neutral-800" htmlFor="programme-start">
                  Start date
                </label>
                <Input
                  id="programme-start"
                  type="date"
                  value={form.startDate}
                  onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-neutral-800" htmlFor="programme-end">
                  End date
                </label>
                <Input
                  id="programme-end"
                  type="date"
                  value={form.endDate}
                  onChange={(e) => setForm({ ...form, endDate: e.target.value })}
                />
              </div>
            </div>
            <div className="flex items-center gap-2 pt-1">
              <Button
                className="rounded-full bg-neutral-900 px-5 text-white hover:bg-neutral-800"
                onClick={handleCreate}
                disabled={creating}
              >
                {creating ? 'Creating…' : 'Create programme'}
              </Button>
              <Button variant="outline" className="rounded-full" onClick={() => setShowForm(false)}>
                Cancel
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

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
        <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <Card className="self-start">
            <CardHeader>
              <CardTitle>Your programmes</CardTitle>
              <CardDescription>{programmes.length} organised</CardDescription>
            </CardHeader>
            <CardContent>
              {programmes.length === 0 ? (
                <PageEmptyState message="You haven't created a programme yet — use New programme to start one." />
              ) : (
                <div className="space-y-3">
                  {programmes.map((p) => {
                    const counts = p.memberCounts || { students: 0, mentors: 0 };
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => selectProgramme(String(p.id))}
                        className={`block w-full rounded-xl border p-4 text-left transition-colors hover:bg-neutral-50 ${
                          selectedId === String(p.id) ? 'border-neutral-900' : 'border-gray-100'
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <div className="min-w-0 flex-1 space-y-1.5">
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
                          </div>
                          <Badge variant="outline" className={STATUS_COLORS[p.status] || 'bg-gray-50'}>
                            {statusLabel(p.status)}
                          </Badge>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          <div className="space-y-6">
            {!selectedId ? (
              <Card>
                <CardContent className="pt-6">
                  <PageEmptyState message="Select a programme to manage its status, milestones, and members." />
                </CardContent>
              </Card>
            ) : detailLoading ? (
              <PageLoader message="Loading programme…" />
            ) : detailError && !detail ? (
              <Card className="flex flex-col items-center justify-center py-12 text-center">
                <p className="text-red-500 mb-4">{detailError}</p>
                <Button onClick={() => loadDetail(selectedId)} variant="outline">
                  Retry
                </Button>
              </Card>
            ) : detail ? (
              <>
                <Card>
                  <CardHeader>
                    <CardTitle>{detail.title}</CardTitle>
                    <CardDescription>
                      {formatDate(detail.startDate)} – {formatDate(detail.endDate)}
                      {detail.theme ? ` · ${detail.theme}` : ''}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {detailError && (
                      <div
                        className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
                        role="alert"
                      >
                        <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                        <span>{detailError}</span>
                      </div>
                    )}
                    <div className="flex flex-wrap items-end gap-3">
                      <div className="space-y-1.5">
                        <label className="text-sm font-medium text-neutral-800" htmlFor="programme-status">
                          Status
                        </label>
                        <select
                          id="programme-status"
                          value={statusDraft}
                          onChange={(e) => setStatusDraft(e.target.value)}
                          className={inputClass + ' w-44'}
                        >
                          <option value="UPCOMING">Upcoming</option>
                          <option value="ACTIVE">Active</option>
                          <option value="CLOSED">Closed</option>
                        </select>
                      </div>
                      <Button
                        size="sm"
                        className="rounded-full bg-neutral-900 px-4 text-white hover:bg-neutral-800"
                        onClick={handleStatusSave}
                        disabled={savingStatus || !statusDraft || statusDraft === detail.status}
                      >
                        {savingStatus ? 'Saving…' : 'Save status'}
                      </Button>
                      <p className="text-xs text-neutral-500">
                        Joining is open while a programme is upcoming or active, and closes when it
                        is closed. Dates: {toDateInput(detail.startDate)} to {toDateInput(detail.endDate)}.
                      </p>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Milestone className="h-5 w-5" /> Milestones
                    </CardTitle>
                    <CardDescription>Shared checkpoints every member sees, in due-date order</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {milestones.length === 0 ? (
                      <PageEmptyState message="No milestones yet — add the first checkpoint below." />
                    ) : (
                      <div className="space-y-2">
                        {milestones.map((m: any) => (
                          <div
                            key={m.id}
                            className="flex items-center gap-3 rounded-xl border border-gray-100 p-3"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-semibold text-neutral-900">{m.title}</p>
                              <p className="text-xs text-neutral-500">Due {formatDate(m.dueDate)}</p>
                            </div>
                            <Button
                              size="sm"
                              variant="outline"
                              className="rounded-full"
                              onClick={() => handleRemoveMilestone(m)}
                            >
                              <Trash2 className="h-3.5 w-3.5 mr-1" /> Remove
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                    {milestoneError && (
                      <div
                        className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
                        role="alert"
                      >
                        <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                        <span>{milestoneError}</span>
                      </div>
                    )}
                    <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
                      <div className="space-y-1.5">
                        <label className="text-sm font-medium text-neutral-800" htmlFor="milestone-title">
                          New milestone
                        </label>
                        <Input
                          id="milestone-title"
                          value={milestoneForm.title}
                          onChange={(e) => setMilestoneForm({ ...milestoneForm, title: e.target.value })}
                          placeholder="e.g. First mentor session done"
                          maxLength={140}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-sm font-medium text-neutral-800" htmlFor="milestone-due">
                          Due date
                        </label>
                        <Input
                          id="milestone-due"
                          type="date"
                          value={milestoneForm.dueDate}
                          onChange={(e) => setMilestoneForm({ ...milestoneForm, dueDate: e.target.value })}
                        />
                      </div>
                      <Button
                        className="rounded-full bg-neutral-900 px-4 text-white hover:bg-neutral-800"
                        onClick={handleAddMilestone}
                        disabled={addingMilestone}
                      >
                        {addingMilestone ? 'Adding…' : 'Add milestone'}
                      </Button>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Users className="h-5 w-5" /> Members
                    </CardTitle>
                    <CardDescription>
                      {students.length} students · {mentors.length} mentors
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-5">
                    <div>
                      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
                        Students
                      </p>
                      {students.length === 0 ? (
                        <PageEmptyState message="No students have joined yet." />
                      ) : (
                        <div className="space-y-2">
                          {students.map((s: any) => (
                            <div
                              key={s.userId}
                              className="flex items-center gap-3 rounded-xl border border-gray-100 p-3"
                            >
                              <p className="truncate text-sm font-semibold text-neutral-900">{s.name}</p>
                              <span className="text-xs text-neutral-500">Student</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    <div>
                      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
                        Mentors
                      </p>
                      {mentors.length === 0 ? (
                        <PageEmptyState message="No mentors have joined yet." />
                      ) : (
                        <div className="space-y-2">
                          {mentors.map((m: any) => (
                            <div
                              key={m.userId}
                              className="flex items-center gap-3 rounded-xl border border-gray-100 p-3"
                            >
                              <p className="truncate text-sm font-semibold text-neutral-900">{m.name}</p>
                              <span className="text-xs text-neutral-500">Mentor</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>
              </>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
