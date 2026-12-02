'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  Search,
  X,
  Pencil,
  Ban,
  ShieldCheck,
  Trash2,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { adminService, userService } from '@/services/api';
import { useRoleGuard } from '@/lib/use-role-guard';
import { PageLoader, PageHeader } from '@/components/dashboard/page-primitives';
import { ThemedConfirm } from '@/components/ui/themed-alert';

/**
 * Admin → Users → All Users (2026-12-01): full user management for
 * ADMIN accounts, backed by the ADMIN-only /admin/users/* routes.
 *
 * Everything on this page is a server read or a server write — the
 * list is re-fetched from the server after every action, and the
 * edit dialog is populated from the server detail read. There is no
 * local-only state masquerading as data.
 *
 * Guards: the signed-in admin's OWN row renders its actions disabled
 * with a hint — the backend refuses self ban/delete/role-change too
 * (lockout protection), but the guard is shown, not discovered by
 * failing. Ban/unban and delete go through themed confirms that name
 * the person; delete wording is explicit that it is irreversible.
 * A banned account gets a 403 ("account suspended") from the API on
 * every call, so a banned user who is signed in sees the app fail to
 * load their data with that message rather than a silent blank.
 */

const ROLE_LABELS: Record<string, string> = {
  STUDENT: 'Student',
  MENTOR: 'Mentor',
  ALUMNI_OFFICER: 'Alumni Officer',
  PLACEMENT_OFFICER: 'Placement Officer',
  ADMIN: 'Admin',
  PENDING: 'No role chosen',
};

const ASSIGNABLE_ROLES = ['STUDENT', 'MENTOR', 'ALUMNI_OFFICER', 'PLACEMENT_OFFICER', 'ADMIN'];

const STATUS_OPTIONS = [
  'NOT_STARTED',
  'SUBMITTED',
  'UNDER_REVIEW',
  'APPROVED',
  'REJECTED',
  'CHANGES_REQUESTED',
];

const PAGE_SIZE = 20;

interface AdminUserRow {
  id: string;
  firstName: string;
  lastName: string;
  name: string;
  email: string;
  role: string;
  status: string;
  onboardingStatus: string;
  verificationStatus: string;
  banned: boolean;
  banReason: string | null;
  createdAt: string;
}

type ConfirmKind = 'ban' | 'unban' | 'delete' | null;

function splitList(value: string): string[] {
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function joinList(value: any): string {
  return Array.isArray(value) ? value.join(', ') : '';
}

export function AdminUserManagement() {
  const { allowed } = useRoleGuard(['ADMIN']);

  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');

  const [myId, setMyId] = useState<string | null>(null);

  const [editDetail, setEditDetail] = useState<any | null>(null);
  const [editForm, setEditForm] = useState<Record<string, any>>({});
  const [editLoading, setEditLoading] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [roleChoice, setRoleChoice] = useState('');
  const [changingRole, setChangingRole] = useState(false);

  const [confirmKind, setConfirmKind] = useState<ConfirmKind>(null);
  const [confirmUser, setConfirmUser] = useState<AdminUserRow | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 300);
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, [search]);

  const loadUsers = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await adminService.listUsers({
        q: debouncedSearch || undefined,
        role: roleFilter === 'All' ? undefined : roleFilter,
        onboardingStatus:
          statusFilter === 'All' || statusFilter === 'BANNED' ? undefined : statusFilter,
        banned: statusFilter === 'BANNED' ? 'true' : undefined,
        page,
        limit: PAGE_SIZE,
      });
      setUsers(data.items as AdminUserRow[]);
      setTotal(data.total);
      setTotalPages(data.totalPages);
    } catch (err: any) {
      console.error(err);
      setError(err?.message || 'Failed to fetch platform users.');
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, roleFilter, statusFilter, page]);

  useEffect(() => {
    if (!allowed) return;
    loadUsers();
  }, [allowed, loadUsers]);

  useEffect(() => {
    if (!allowed) return;
    let cancelled = false;
    userService
      .getMe()
      .then((me: any) => {
        if (!cancelled && me?.id) setMyId(me.id);
      })
      .catch(() => {
        /* the guard hint simply stays off if /me fails */
      });
    return () => {
      cancelled = true;
    };
  }, [allowed]);

  if (!allowed) {
    return <PageLoader message="Verifying access…" />;
  }

  const isSelf = (u: AdminUserRow) => myId !== null && u.id === myId;

  // ── Edit dialog ──────────────────────────────────────────────

  const openEdit = async (u: AdminUserRow) => {
    setEditError(null);
    setEditLoading(true);
    setEditDetail(null);
    try {
      const detail = await adminService.getUserDetail(u.id);
      setEditDetail(detail);
      setRoleChoice(detail.role);
      const profile = detail.studentProfile || detail.mentorProfile || {};
      setEditForm({
        firstName: detail.firstName || '',
        lastName: detail.lastName || '',
        programme: profile.programme || '',
        school: profile.school || '',
        yearOfStudy: profile.yearOfStudy ?? '',
        graduationYear: profile.graduationYear ?? '',
        interests: joinList(profile.interests),
        mentoringNeeds: profile.mentoringNeeds || '',
        preferredFrequency: profile.preferredFrequency || '',
        careerGoals: joinList(profile.careerGoals),
        targetRole: profile.targetRole || '',
        targetIndustry: profile.targetIndustry || '',
        currentSkills: joinList(profile.currentSkills),
        currentCompany: profile.currentCompany || '',
        currentDesignation: profile.currentDesignation || '',
        yearsOfExperience: profile.yearsOfExperience ?? '',
        industry: profile.industry || '',
        expertise: joinList(profile.expertise),
        mentoringAreas: joinList(profile.mentoringAreas),
        bio: profile.bio || '',
        careerSummary: profile.careerSummary || '',
        maxCapacity: profile.maxCapacity ?? '',
        acceptingMentees: profile.acceptingMentees !== false,
      });
    } catch (err: any) {
      setActionError(err?.message || 'Failed to load that user.');
    } finally {
      setEditLoading(false);
    }
  };

  const closeEdit = () => {
    setEditDetail(null);
    setEditError(null);
  };

  const setField = (key: string, value: any) =>
    setEditForm((prev) => ({ ...prev, [key]: value }));

  const handleSaveEdit = async () => {
    if (!editDetail) return;
    const role = editDetail.role;
    const body: Record<string, any> = {
      firstName: editForm.firstName,
      lastName: editForm.lastName,
    };
    const num = (v: any) => (v === '' || v === null || v === undefined ? undefined : Number(v));
    if (role === 'STUDENT') {
      body.programme = editForm.programme;
      body.school = editForm.school;
      body.yearOfStudy = num(editForm.yearOfStudy);
      body.graduationYear = num(editForm.graduationYear);
      body.interests = splitList(editForm.interests || '');
      body.mentoringNeeds = editForm.mentoringNeeds;
      body.preferredFrequency = editForm.preferredFrequency;
      body.careerGoals = splitList(editForm.careerGoals || '');
      body.targetRole = editForm.targetRole;
      body.targetIndustry = editForm.targetIndustry;
      body.currentSkills = splitList(editForm.currentSkills || '');
    } else if (role === 'MENTOR') {
      body.programme = editForm.programme;
      body.graduationYear = num(editForm.graduationYear);
      body.currentCompany = editForm.currentCompany;
      body.currentDesignation = editForm.currentDesignation;
      body.yearsOfExperience = num(editForm.yearsOfExperience);
      body.industry = editForm.industry;
      body.expertise = splitList(editForm.expertise || '');
      body.mentoringAreas = splitList(editForm.mentoringAreas || '');
      body.bio = editForm.bio;
      body.careerSummary = editForm.careerSummary;
      body.maxCapacity = num(editForm.maxCapacity);
      body.acceptingMentees = !!editForm.acceptingMentees;
    }
    // Drop undefined values (cleared numeric fields are simply not sent).
    for (const key of Object.keys(body)) {
      if (body[key] === undefined) delete body[key];
    }
    try {
      setSaving(true);
      setEditError(null);
      await adminService.updateUser(editDetail.id, body);
      setActionNotice(`Profile updated for ${editDetail.firstName} ${editDetail.lastName}.`);
      closeEdit();
      await loadUsers();
    } catch (err: any) {
      setEditError(err?.message || 'Failed to save the profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleChangeRole = async () => {
    if (!editDetail || !roleChoice || roleChoice === editDetail.role) return;
    try {
      setChangingRole(true);
      setEditError(null);
      const updated = await adminService.changeUserRole(editDetail.id, roleChoice);
      setEditDetail(updated);
      setRoleChoice(updated.role);
      setActionNotice(
        `${updated.firstName} ${updated.lastName} is now a ${ROLE_LABELS[updated.role] || updated.role}.`,
      );
      await loadUsers();
    } catch (err: any) {
      setEditError(err?.message || 'Failed to change the role.');
    } finally {
      setChangingRole(false);
    }
  };

  // ── Ban / unban / delete ─────────────────────────────────────

  const openConfirm = (kind: ConfirmKind, u: AdminUserRow) => {
    setConfirmKind(kind);
    setConfirmUser(u);
    setActionError(null);
  };

  const handleConfirm = async () => {
    if (!confirmKind || !confirmUser) return;
    try {
      setConfirmBusy(true);
      if (confirmKind === 'ban') {
        await adminService.banUser(confirmUser.id);
        setActionNotice(`${confirmUser.name} has been banned. Their data is kept; every API call from their account now returns a 403 "account suspended" response until they are unbanned.`);
      } else if (confirmKind === 'unban') {
        await adminService.unbanUser(confirmUser.id);
        setActionNotice(`${confirmUser.name} has been unbanned and can use the platform again.`);
      } else if (confirmKind === 'delete') {
        await adminService.deleteUser(confirmUser.id);
        setActionNotice(`${confirmUser.name}'s platform account has been deleted.`);
      }
      setConfirmKind(null);
      setConfirmUser(null);
      await loadUsers();
    } catch (err: any) {
      setActionError(err?.message || 'That action failed.');
      setConfirmKind(null);
      setConfirmUser(null);
    } finally {
      setConfirmBusy(false);
    }
  };

  const confirmCopy = (() => {
    if (!confirmUser) return { title: '', message: '', label: 'Confirm' };
    if (confirmKind === 'ban') {
      return {
        title: `Ban ${confirmUser.name}?`,
        message: `${confirmUser.name} (${confirmUser.email}) will be signed out of the platform in effect: every API call from their account will fail with a 403 "account suspended" message. Nothing is deleted, and you can unban them at any time.`,
        label: 'Ban user',
      };
    }
    if (confirmKind === 'unban') {
      return {
        title: `Unban ${confirmUser.name}?`,
        message: `${confirmUser.name} (${confirmUser.email}) will be able to use the platform again immediately.`,
        label: 'Unban user',
      };
    }
    return {
      title: `Delete ${confirmUser.name}?`,
      message: `This permanently deletes ${confirmUser.name}'s platform account (${confirmUser.email}), including their profile, verification records, availability and private data. Content they created with other people (messages, mentorship history) stays for the other participants. This cannot be undone. Their separate Clerk sign-in identity is not touched by the backend — remove it from the Clerk dashboard if needed.`,
      label: 'Delete permanently',
    };
  })();

  // ── Render ───────────────────────────────────────────────────

  const textField = (
    label: string,
    key: string,
    opts: { type?: string; placeholder?: string; textarea?: boolean } = {},
  ) => (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-lpu-text-secondary">{label}</span>
      {opts.textarea ? (
        <textarea
          className="w-full rounded-xl bg-lpu-input-bg px-3 py-2 text-sm text-gray-800 outline-none focus:ring-2 focus:ring-neutral-900"
          rows={3}
          value={editForm[key] ?? ''}
          onChange={(e) => setField(key, e.target.value)}
          placeholder={opts.placeholder}
        />
      ) : (
        <Input
          type={opts.type || 'text'}
          value={editForm[key] ?? ''}
          onChange={(e) => setField(key, e.target.value)}
          placeholder={opts.placeholder}
        />
      )}
    </label>
  );

  return (
    <div className="space-y-6 pb-10">
      <PageHeader
        title="All Users"
        description="Search, edit, change roles, ban or delete any account on the platform. Every change is written on the server and audit-logged."
      />

      {actionNotice && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {actionNotice}
        </div>
      )}
      {actionError && (
        <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {actionError}
        </div>
      )}

      <Card>
        <CardHeader className="flex flex-col md:flex-row md:items-center justify-between space-y-4 md:space-y-0">
          <div>
            <CardTitle>Platform users</CardTitle>
            <CardDescription>
              {total} account{total === 1 ? '' : 's'} match the current filters.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-lpu-text-muted" />
              <Input
                placeholder="Search name or email…"
                className="pl-9 w-full sm:w-64"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <select
              className="h-11 rounded-xl bg-lpu-input-bg border-0 px-4 py-2 text-sm text-gray-700 focus:ring-2 focus:ring-neutral-900 outline-none cursor-pointer"
              value={roleFilter}
              onChange={(e) => {
                setRoleFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="All">All Roles</option>
              {ASSIGNABLE_ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
              <option value="PENDING">No role chosen</option>
            </select>
            <select
              className="h-11 rounded-xl bg-lpu-input-bg border-0 px-4 py-2 text-sm text-gray-700 focus:ring-2 focus:ring-neutral-900 outline-none cursor-pointer"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="All">All Statuses</option>
              {STATUS_OPTIONS.map((s) => (
                <option key={s} value={s}>
                  {s.replace(/_/g, ' ')}
                </option>
              ))}
              <option value="BANNED">Banned</option>
            </select>
          </div>
        </CardHeader>
        <CardContent>
          <div className="rounded-2xl border border-lpu-border overflow-hidden">
            <div className="overflow-x-auto">
              {loading ? (
                <div className="p-8 text-center text-gray-500 animate-pulse">Loading platform users…</div>
              ) : error ? (
                <div className="p-8 text-center text-red-500">{error}</div>
              ) : (
                <table className="w-full text-sm text-left">
                  <thead className="bg-lpu-bg text-lpu-text-secondary border-b border-lpu-border">
                    <tr>
                      <th className="px-4 py-3 font-medium">Name</th>
                      <th className="px-4 py-3 font-medium">Email</th>
                      <th className="px-4 py-3 font-medium">Role</th>
                      <th className="px-4 py-3 font-medium">Onboarding</th>
                      <th className="px-4 py-3 font-medium">Joined</th>
                      <th className="px-4 py-3 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-lpu-border">
                    {users.map((u) => {
                      const self = isSelf(u);
                      return (
                        <tr key={u.id} className="hover:bg-gray-50/50 transition-colors">
                          <td className="px-4 py-3 font-medium text-lpu-text-primary">
                            <div className="flex items-center gap-2">
                              <div className="h-8 w-8 rounded-full bg-neutral-100 flex items-center justify-center text-neutral-900 font-bold text-xs">
                                {(u.name || u.email || '?').charAt(0)}
                              </div>
                              <span>{u.name || '—'}</span>
                              {u.banned && (
                                <Badge variant="destructive" className="bg-red-100 text-red-700 hover:bg-red-100">
                                  Banned
                                </Badge>
                              )}
                              {self && (
                                <Badge variant="outline" className="border-gray-300 text-gray-500">
                                  Your account
                                </Badge>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-lpu-text-secondary">{u.email}</td>
                          <td className="px-4 py-3">
                            <Badge variant="outline" className="border-gray-200">
                              {ROLE_LABELS[u.role] || u.role}
                            </Badge>
                          </td>
                          <td className="px-4 py-3 text-lpu-text-secondary">
                            {u.onboardingStatus?.replace(/_/g, ' ') || '—'}
                          </td>
                          <td className="px-4 py-3 text-lpu-text-secondary">
                            {u.createdAt ? new Date(u.createdAt).toLocaleDateString() : '—'}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center justify-end gap-2">
                              <Button
                                variant="outline"
                                size="sm"
                                className="border-gray-200"
                                onClick={() => openEdit(u)}
                              >
                                <Pencil className="mr-1 h-3.5 w-3.5" />
                                Edit
                              </Button>
                              {u.banned ? (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                                  disabled={self}
                                  title={self ? 'You cannot change your own account status.' : undefined}
                                  onClick={() => openConfirm('unban', u)}
                                >
                                  <ShieldCheck className="mr-1 h-3.5 w-3.5" />
                                  Unban
                                </Button>
                              ) : (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="border-amber-200 text-amber-700 hover:bg-amber-50"
                                  disabled={self}
                                  title={self ? 'You cannot ban your own account.' : undefined}
                                  onClick={() => openConfirm('ban', u)}
                                >
                                  <Ban className="mr-1 h-3.5 w-3.5" />
                                  Ban
                                </Button>
                              )}
                              <Button
                                variant="outline"
                                size="sm"
                                className="border-red-200 text-red-600 hover:bg-red-50"
                                disabled={self}
                                title={self ? 'You cannot delete your own account.' : undefined}
                                onClick={() => openConfirm('delete', u)}
                              >
                                <Trash2 className="mr-1 h-3.5 w-3.5" />
                                Delete
                              </Button>
                            </div>
                            {self && (
                              <p className="mt-1 text-right text-xs text-gray-400">
                                Ban, delete and role changes are disabled for your own account.
                              </p>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {users.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-4 py-12 text-center text-lpu-text-secondary">
                          No users found matching your filters.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between text-sm text-lpu-text-secondary">
            <span>
              Page {page} of {totalPages} · {total} total
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                className="border-gray-200"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="h-4 w-4" />
                Prev
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="border-gray-200"
                disabled={page >= totalPages || loading}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {editLoading && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm">
          <div className="bg-white rounded-3xl shadow-xl px-8 py-6 text-sm text-gray-600 animate-pulse">
            Loading user…
          </div>
        </div>
      )}

      {editDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm" onClick={closeEdit}>
          <div
            className="bg-white rounded-3xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-between items-center p-6 border-b border-gray-100">
              <div>
                <h2 className="text-xl font-bold text-gray-900">
                  Edit {editDetail.firstName} {editDetail.lastName}
                </h2>
                <p className="text-sm text-gray-500">
                  {editDetail.email} · {ROLE_LABELS[editDetail.role] || editDetail.role} ·{' '}
                  {editDetail.onboardingStatus?.replace(/_/g, ' ')}
                  {editDetail.banned ? ' · BANNED' : ''}
                </p>
              </div>
              <button
                onClick={closeEdit}
                className="text-gray-400 hover:text-gray-600 transition-colors p-1 rounded-full hover:bg-gray-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-6 space-y-6">
              {editError && (
                <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                  {editError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {textField('First name', 'firstName')}
                {textField('Last name', 'lastName')}
              </div>

              {editDetail.role === 'STUDENT' && (
                <div className="space-y-4">
                  <h3 className="text-sm font-semibold text-gray-900">Student profile</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {textField('Programme', 'programme')}
                    {textField('School', 'school')}
                    {textField('Year of study', 'yearOfStudy', { type: 'number' })}
                    {textField('Graduation year', 'graduationYear', { type: 'number' })}
                    {textField('Target role', 'targetRole')}
                    {textField('Target industry', 'targetIndustry')}
                    {textField('Preferred mentoring frequency', 'preferredFrequency')}
                    {textField('Mentoring needs', 'mentoringNeeds')}
                  </div>
                  {textField('Interests (comma separated)', 'interests')}
                  {textField('Career goals (comma separated)', 'careerGoals')}
                  {textField('Current skills (comma separated)', 'currentSkills')}
                </div>
              )}

              {editDetail.role === 'MENTOR' && (
                <div className="space-y-4">
                  <h3 className="text-sm font-semibold text-gray-900">Mentor profile</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {textField('Programme', 'programme')}
                    {textField('Graduation year', 'graduationYear', { type: 'number' })}
                    {textField('Current company', 'currentCompany')}
                    {textField('Current designation', 'currentDesignation')}
                    {textField('Years of experience', 'yearsOfExperience', { type: 'number' })}
                    {textField('Industry', 'industry')}
                    {textField('Max mentees', 'maxCapacity', { type: 'number' })}
                  </div>
                  {textField('Expertise (comma separated)', 'expertise')}
                  {textField('Mentoring areas (comma separated)', 'mentoringAreas')}
                  {textField('Bio', 'bio', { textarea: true })}
                  {textField('Career summary', 'careerSummary', { textarea: true })}
                  <label className="flex items-center gap-2 text-sm text-gray-700">
                    <input
                      type="checkbox"
                      className="rounded border-gray-300 text-neutral-900 focus:ring-neutral-900"
                      checked={!!editForm.acceptingMentees}
                      onChange={(e) => setField('acceptingMentees', e.target.checked)}
                    />
                    Accepting new mentees
                  </label>
                  <p className="text-xs text-gray-400">
                    Verification status: {editDetail.mentorProfile?.verificationStatus || editDetail.verificationStatus || '—'}.
                    Editing a profile never changes verification — that stays with the verification queue.
                  </p>
                </div>
              )}

              {(editDetail.role === 'ADMIN' ||
                editDetail.role === 'ALUMNI_OFFICER' ||
                editDetail.role === 'PLACEMENT_OFFICER' ||
                editDetail.role === 'PENDING') && (
                <p className="text-sm text-gray-500">
                  This account has no student or mentor profile — only the name can be edited
                  here. Use the role change below to move it to Student or Mentor first if it
                  needs a profile.
                </p>
              )}

              <div className="flex gap-3 pt-2">
                <Button onClick={handleSaveEdit} disabled={saving} className="flex-1">
                  {saving ? 'Saving…' : 'Save profile changes'}
                </Button>
                <Button variant="outline" onClick={closeEdit} className="border-gray-200">
                  Cancel
                </Button>
              </div>

              <div className="border-t border-gray-100 pt-5">
                <h3 className="text-sm font-semibold text-gray-900 mb-1">Change role</h3>
                <p className="text-xs text-gray-400 mb-3">
                  Moving to Student or Mentor creates the matching empty profile if none exists.
                  It never marks a mentor as verified — verification stays honest and separate.
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  <select
                    className="h-11 rounded-xl bg-lpu-input-bg border-0 px-4 py-2 text-sm text-gray-700 focus:ring-2 focus:ring-neutral-900 outline-none cursor-pointer"
                    value={roleChoice}
                    disabled={isSelf(editDetail)}
                    onChange={(e) => setRoleChoice(e.target.value)}
                  >
                    {editDetail.role === 'PENDING' && (
                      <option value="PENDING">No role chosen (current)</option>
                    )}
                    {ASSIGNABLE_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABELS[r]}
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="outline"
                    className="border-gray-200"
                    disabled={
                      changingRole ||
                      isSelf(editDetail) ||
                      !roleChoice ||
                      roleChoice === editDetail.role
                    }
                    onClick={handleChangeRole}
                  >
                    {changingRole ? 'Changing…' : 'Change role'}
                  </Button>
                  {isSelf(editDetail) && (
                    <span className="text-xs text-gray-400">
                      You cannot change your own role — ask another administrator.
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <ThemedConfirm
        open={confirmKind !== null && confirmUser !== null}
        title={confirmCopy.title}
        message={confirmCopy.message}
        confirmLabel={confirmBusy ? 'Working…' : confirmCopy.label}
        danger={confirmKind === 'delete' || confirmKind === 'ban'}
        onConfirm={handleConfirm}
        onClose={() => {
          if (!confirmBusy) {
            setConfirmKind(null);
            setConfirmUser(null);
          }
        }}
      />
    </div>
  );
}
