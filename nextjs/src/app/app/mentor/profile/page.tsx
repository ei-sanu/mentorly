'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useUser } from '@/lib/mock-auth';
import { userService, mentorService, kudosService } from '@/services/api';
import type { AvailabilitySlot, MentorLeave } from '@/types';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { InitialsAvatar } from '@/components/ui/initials-avatar';
import {
  Briefcase,
  Mail,
  Phone,
  ShieldCheck,
  ShieldAlert,
  Loader2,
  CheckCircle2,
  Award,
  Building2,
  GraduationCap,
  X,
  Users,
  Copy,
  Check,
  Eye,
  EyeOff,
  Heart,
  ExternalLink,
} from 'lucide-react';

interface MeUser {
  firstName: string;
  lastName: string;
  email: string;
  lpuRegistrationNumber?: string;
  phoneDetails?: { verified?: boolean; e164?: string };
}

interface MentorProfileData {
  programme: string;
  graduationYear: number;
  currentCompany: string;
  currentDesignation: string;
  yearsOfExperience: number;
  industry: string;
  expertise: string[];
  mentoringAreas: string[];
  bio: string;
  careerSummary: string;
  maxCapacity: number;
  currentMenteesCount: number;
  acceptingMentees: boolean;
  verificationStatus: string;
}

const VERIFICATION_STYLES: Record<string, { cls: string; label: string }> = {
  VERIFIED: { cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', label: 'Verified Alumni' },
  PENDING: { cls: 'bg-amber-50 text-amber-700 border-amber-200', label: 'Verification Pending' },
  REJECTED: { cls: 'bg-red-50 text-red-700 border-red-200', label: 'Verification Rejected' },
  EXPIRED: { cls: 'bg-gray-100 text-gray-600 border-gray-200', label: 'Verification Expired' },
};

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function formatLeaveDate(iso: string): string {
  return new Date(String(iso).slice(0, 10)).toLocaleDateString([], {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export default function MentorProfilePage() {
  const { user, refreshUser } = useUser();
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [savingSection, setSavingSection] = useState<string | null>(null);
  const [saveMsg, setSaveMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [meUser, setMeUser] = useState<MeUser | null>(null);

  const [programme, setProgramme] = useState('');
  const [graduationYear, setGraduationYear] = useState('');
  const [currentCompany, setCurrentCompany] = useState('');
  const [currentDesignation, setCurrentDesignation] = useState('');
  const [yearsOfExperience, setYearsOfExperience] = useState('');
  const [industry, setIndustry] = useState('');
  const [expertise, setExpertise] = useState<string[]>([]);
  const [expertiseInput, setExpertiseInput] = useState('');
  const [mentoringAreas, setMentoringAreas] = useState<string[]>([]);
  const [bio, setBio] = useState('');
  const [careerSummary, setCareerSummary] = useState('');

  const [maxCapacity, setMaxCapacity] = useState('3');
  const [verificationStatus, setVerificationStatus] = useState('PENDING');

  // Last values loaded from the backend — an empty input falls back to
  // these, never to a computed year (match-fix, 2026-11-20).
  const [loadedGraduationYear, setLoadedGraduationYear] = useState<number | null>(null);
  const [loadedYearsOfExperience, setLoadedYearsOfExperience] = useState<number | null>(null);

  // Read-only mirror of the Availability page (Item 5): own weekly slots
  // + leaves. Loaded separately so an availability failure never blocks
  // the profile itself.
  const [slots, setSlots] = useState<AvailabilitySlot[]>([]);
  const [leaves, setLeaves] = useState<MentorLeave[]>([]);

  // Public profile + kudos (Programme Slice 5, 2026-11-30): the
  // mentor profile's own id + visibility come from the getMyProfile
  // payload; the received kudos from GET /mentors/me/kudos. Both are
  // loaded separately so a failure never blocks the profile itself.
  const [myProfileId, setMyProfileId] = useState('');
  const [profileIsPublic, setProfileIsPublic] = useState(true);
  const [linkCopied, setLinkCopied] = useState(false);
  const [myKudos, setMyKudos] = useState<any[]>([]);
  const [kudosBusyId, setKudosBusyId] = useState<string | null>(null);

  // Role guard
  useEffect(() => {
    if (user && user.role !== 'MENTOR') {
      router.replace(`/app/${user.role.toLowerCase().replace('_', '-')}/dashboard`);
    }
  }, [user, router]);

  async function loadAvailability() {
    try {
      const [s, l] = await Promise.all([
        mentorService.getMyAvailability(),
        mentorService.getMyLeaves(),
      ]);
      if (Array.isArray(s)) setSlots(s);
      if (Array.isArray(l)) setLeaves(l);
    } catch {
      // Read-only mirror — never block the profile on it.
    }
  }

  async function loadMyKudos() {
    try {
      const res: any = await kudosService.getMine();
      const data = res?.data ?? res;
      if (Array.isArray(data?.kudos)) setMyKudos(data.kudos);
    } catch {
      // The kudos card is an extra — never block the profile on it.
    }
  }

  const handleToggleKudosHidden = async (kudos: any) => {
    try {
      setKudosBusyId(String(kudos.id));
      await kudosService.setHidden(String(kudos.id), !kudos.hidden);
      await loadMyKudos();
    } catch (err: any) {
      flash('error', err.message || 'Could not update that kudos.');
    } finally {
      setKudosBusyId(null);
    }
  };

  const publicProfileUrl =
    myProfileId && typeof window !== 'undefined'
      ? `${window.location.origin}/mentors/${myProfileId}`
      : '';

  const handleCopyPublicLink = async () => {
    if (!publicProfileUrl) return;
    try {
      await navigator.clipboard.writeText(publicProfileUrl);
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 2000);
    } catch {
      flash('error', 'Could not copy the link — copy it from the address shown instead.');
    }
  };

  useEffect(() => {
    async function load() {
      try {
        const [me, profile] = await Promise.all([userService.getMe(), mentorService.getMyProfile()]);
        if (me) {
          setMeUser(me);
          setFirstName(me.firstName || '');
          setLastName(me.lastName || '');
        }
        if (profile) {
          setProgramme(profile.programme || '');
          setGraduationYear(profile.graduationYear ? String(profile.graduationYear) : '');
          setCurrentCompany(profile.currentCompany || '');
          setCurrentDesignation(profile.currentDesignation || '');
          setYearsOfExperience(profile.yearsOfExperience != null ? String(profile.yearsOfExperience) : '');
          setIndustry(profile.industry || '');
          setExpertise(Array.isArray(profile.expertise) ? profile.expertise : []);
          setMentoringAreas(Array.isArray(profile.mentoringAreas) ? profile.mentoringAreas : []);
          setBio(profile.bio || '');
          setCareerSummary(profile.careerSummary || '');
          setMaxCapacity(profile.maxCapacity != null ? String(profile.maxCapacity) : '3');
          setLoadedGraduationYear(typeof profile.graduationYear === 'number' ? profile.graduationYear : null);
          setLoadedYearsOfExperience(typeof profile.yearsOfExperience === 'number' ? profile.yearsOfExperience : null);
          setVerificationStatus(profile.verificationStatus || 'PENDING');
          setMyProfileId(String((profile as any).id || (profile as any)._id || ''));
          setProfileIsPublic((profile as any).profileVisibility !== false);
        }
      } catch (err) {
        console.error('Failed to load mentor profile:', err);
      } finally {
        setLoading(false);
      }
    }
    if (user && user.role === 'MENTOR') {
      load();
      loadAvailability();
      loadMyKudos();
    }
  }, [user]);

  const flash = (type: 'success' | 'error', text: string) => {
    setSaveMsg({ type, text });
    setTimeout(() => setSaveMsg(null), 3500);
  };

  const handleSavePersonal = async () => {
    setSavingSection('personal');
    try {
      const trimmedFirst = firstName.trim();
      const trimmedLast = lastName.trim();
      await userService.updateMe({ firstName: trimmedFirst, lastName: trimmedLast });
      // Push the new name into the app shell (sidebar/header read it
      // from useUser(), not from /me) — see mock-auth refreshUser.
      await refreshUser?.({ firstName: trimmedFirst, lastName: trimmedLast });
      flash('success', 'Personal information updated.');
    } catch (err: any) {
      flash('error', err.message || 'Failed to update personal information.');
    } finally {
      setSavingSection(null);
    }
  };

  const handleSaveProfessional = async () => {
    setSavingSection('professional');
    try {
      const parsedGraduationYear = parseInt(graduationYear, 10);
      const parsedYearsOfExperience = parseInt(yearsOfExperience, 10);
      // Empty input → keep what is already stored; omit the field when
      // nothing was ever stored. Never write a computed year (the old
      // `|| currentYear - 3` silently invented one) — match-fix 2026-11-20.
      await mentorService.updateMyProfile({
        programme: programme.trim(),
        ...(Number.isNaN(parsedGraduationYear)
          ? loadedGraduationYear != null
            ? { graduationYear: loadedGraduationYear }
            : {}
          : { graduationYear: parsedGraduationYear }),
        currentCompany: currentCompany.trim(),
        currentDesignation: currentDesignation.trim(),
        ...(Number.isNaN(parsedYearsOfExperience)
          ? loadedYearsOfExperience != null
            ? { yearsOfExperience: loadedYearsOfExperience }
            : {}
          : { yearsOfExperience: parsedYearsOfExperience }),
        industry: industry.trim(),
        bio: bio.trim(),
        careerSummary: careerSummary.trim(),
        expertise,
        mentoringAreas,
      });
      flash('success', 'Professional profile updated.');
    } catch (err: any) {
      flash('error', err.message || 'Failed to update professional profile.');
    } finally {
      setSavingSection(null);
    }
  };

  const handleSaveCapacity = async () => {
    setSavingSection('capacity');
    try {
      // Clamp to the input's own 1–20 range: the min/max attributes
      // alone do not stop a typed 0 or 99 from being sent, and the DTO
      // only checks @IsInt (match-fix, 2026-11-20). Lowering capacity
      // below the current mentee count is allowed (winding down) —
      // requests are gated backend-side and the badge clamps at 0.
      const parsed = parseInt(maxCapacity, 10);
      const clamped = Number.isNaN(parsed) ? 1 : Math.min(20, Math.max(1, parsed));
      await mentorService.updateMyProfile({ maxCapacity: clamped });
      setMaxCapacity(String(clamped));
      flash('success', 'Mentee capacity updated.');
    } catch (err: any) {
      flash('error', err.message || 'Failed to update capacity.');
    } finally {
      setSavingSection(null);
    }
  };

  const addTag = () => {
    const v = expertiseInput.trim();
    if (v && !expertise.some((s) => s.toLowerCase() === v.toLowerCase())) {
      setExpertise([...expertise, v]);
    }
    setExpertiseInput('');
  };

  if (!user || user.role !== 'MENTOR' || loading) {
    return (
      <div className="max-w-5xl mx-auto pb-10 space-y-6">
        <div className="h-8 bg-gray-200 rounded-full w-48 animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Card className="animate-pulse"><CardContent className="h-80" /></Card>
          <Card className="animate-pulse lg:col-span-2"><CardContent className="h-80" /></Card>
        </div>
      </div>
    );
  }

  const phoneVerified = !!meUser?.phoneDetails?.verified;
  const verification = VERIFICATION_STYLES[verificationStatus] ?? VERIFICATION_STYLES.PENDING;

  return (
    <div className="space-y-6 max-w-5xl mx-auto pb-10">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-gray-900">Mentor Profile</h1>
          <p className="text-lpu-text-secondary mt-1">This is how students see you on MentorConnect.</p>
        </div>
        <Badge variant="outline" className={verification.cls}>
          <ShieldCheck className="h-3.5 w-3.5 mr-1" /> {verification.label}
        </Badge>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column - Identity card */}
        <div className="space-y-6">
          <Card>
            <CardContent className="pt-6">
              <div className="flex flex-col items-center">
                {/* Initials only — same large circle as before, now the shared component. */}
                <InitialsAvatar
                  firstName={firstName || user.firstName}
                  lastName={lastName || user.lastName}
                  email={user.email}
                  className="h-28 w-28 border-4 border-white bg-neutral-100 text-3xl font-bold text-neutral-900 shadow-sm"
                />
                <h2 className="text-xl font-bold mt-4">{firstName} {lastName}</h2>
                <p className="text-lpu-text-secondary text-sm text-center">
                  {currentDesignation || 'Alumni'}{currentCompany ? ` @ ${currentCompany}` : ''}
                </p>

                <div className="w-full mt-6 space-y-3">
                  <div className="flex items-center gap-3 text-sm text-gray-600">
                    <Mail className="h-4 w-4 text-gray-400 shrink-0" />
                    <span className="truncate">{user.email}</span>
                  </div>
                  <div className="flex items-center gap-3 text-sm text-gray-600">
                    <Phone className="h-4 w-4 text-gray-400 shrink-0" />
                    <span>{phoneVerified ? meUser?.phoneDetails?.e164 || 'Verified' : 'Not verified'}</span>
                    {phoneVerified ? (
                      <ShieldCheck className="h-4 w-4 text-emerald-500 shrink-0" />
                    ) : (
                      <ShieldAlert className="h-4 w-4 text-amber-500 shrink-0" />
                    )}
                  </div>
                  <div className="flex items-center gap-3 text-sm text-gray-600">
                    <Building2 className="h-4 w-4 text-gray-400 shrink-0" />
                    <span>{industry || 'Industry not set'}</span>
                  </div>
                  <div className="flex items-center gap-3 text-sm text-gray-600">
                    <Users className="h-4 w-4 text-gray-400 shrink-0" />
                    <span>Mentoring up to {maxCapacity} students</span>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Capacity quick card */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Mentee Capacity</CardTitle>
              <CardDescription>Max students you can guide at once.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <input
                type="number"
                min={1}
                max={20}
                value={maxCapacity}
                onChange={(e) => setMaxCapacity(e.target.value)}
                className="w-full h-11 px-4 rounded-xl border border-lpu-border text-sm focus:ring-2 focus:ring-neutral-900 focus:outline-none"
              />
              <Button onClick={handleSaveCapacity} disabled={savingSection === 'capacity'} variant="outline" className="w-full rounded-xl">
                {savingSection === 'capacity' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Update Capacity'}
              </Button>
            </CardContent>
          </Card>

          {/* Public profile (Programme Slice 5, 2026-11-30): the
              shareable no-login link, from the profile's own id.
              The page at the link renders only the whitelist
              payload; visibility follows the profile's own
              profileVisibility setting. */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Public Profile</CardTitle>
              <CardDescription>Anyone with this link can view your public mentor page — no sign-in needed.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {myProfileId ? (
                <>
                  <p className="break-all rounded-xl border border-lpu-border bg-gray-50 px-3 py-2 text-xs text-gray-600">
                    {publicProfileUrl}
                  </p>
                  <div className="flex gap-2">
                    <Button onClick={handleCopyPublicLink} variant="outline" className="flex-1 rounded-xl">
                      {linkCopied ? (
                        <><Check className="h-4 w-4 mr-2 text-emerald-600" /> Copied</>
                      ) : (
                        <><Copy className="h-4 w-4 mr-2" /> Copy link</>
                      )}
                    </Button>
                    <a href={publicProfileUrl} target="_blank" rel="noreferrer" className="flex-1">
                      <Button variant="outline" className="w-full rounded-xl">
                        <ExternalLink className="h-4 w-4 mr-2" /> View page
                      </Button>
                    </a>
                  </div>
                  <p className="text-xs text-lpu-text-muted">
                    {profileIsPublic
                      ? 'Your profile is public: the page shows your name, headline, company, expertise, bio, real mentorship and feedback numbers, and your visible kudos — never your email or phone.'
                      : 'Your profile visibility is off, so the link currently shows a “profile isn’t public” note instead of your details.'}
                  </p>
                </>
              ) : (
                <p className="text-sm text-lpu-text-muted">Your public link appears once your profile has loaded.</p>
              )}
            </CardContent>
          </Card>

          {/* Availability & Leave — read-only mirror of the Availability page (Item 5) */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Availability & Leave</CardTitle>
              <CardDescription>What students see on your profile.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <p className="text-sm font-medium text-gray-700 mb-2">Weekly slots</p>
                {slots.length === 0 ? (
                  <p className="text-sm text-lpu-text-muted">No weekly slots set.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {slots.map((slot) => (
                      <li key={slot.id} className="text-sm text-gray-700">
                        {DAY_NAMES[slot.dayOfWeek] ?? 'Day'} · {slot.startTime} – {slot.endTime}
                        {slot.timezone ? ` · ${slot.timezone}` : ''}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <p className="text-sm font-medium text-gray-700 mb-2">Leave</p>
                {leaves.length === 0 ? (
                  <p className="text-sm text-lpu-text-muted">No leave set.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {leaves.map((leave) => (
                      <li key={leave.id} className="text-sm text-gray-700">
                        {formatLeaveDate(leave.startDate)} – {formatLeaveDate(leave.endDate)}
                        {leave.reason ? ` · ${leave.reason}` : ''}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <Button variant="outline" className="w-full rounded-xl" onClick={() => router.push('/app/mentor/availability')}>
                Manage weekly slots and leave →
              </Button>
            </CardContent>
          </Card>
        </div>

        {/* Right Column */}
        <div className="lg:col-span-2 space-y-6">
          {/* Personal Information */}
          <Card>
            <CardHeader>
              <CardTitle>Personal Information</CardTitle>
              <CardDescription>Your name as shown to mentees.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700">First Name</label>
                  <input
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    className="w-full h-11 px-4 rounded-xl border border-lpu-border text-sm focus:ring-2 focus:ring-neutral-900 focus:outline-none"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700">Last Name</label>
                  <input
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    className="w-full h-11 px-4 rounded-xl border border-lpu-border text-sm focus:ring-2 focus:ring-neutral-900 focus:outline-none"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700">Email Address</label>
                  <input value={user.email} disabled className="w-full h-11 px-4 rounded-xl border border-lpu-border text-sm bg-gray-50 text-gray-500" />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700">LPU Registration</label>
                  <input
                    value={meUser?.lpuRegistrationNumber ? `${meUser.lpuRegistrationNumber.slice(0, 3)}XXXXX` : '—'}
                    disabled
                    className="w-full h-11 px-4 rounded-xl border border-lpu-border text-sm bg-gray-50 text-gray-500"
                  />
                </div>
              </div>
              <div className="pt-2 text-right">
                <Button onClick={handleSavePersonal} disabled={savingSection === 'personal'} className="bg-neutral-900 hover:bg-neutral-800 text-white rounded-xl">
                  {savingSection === 'personal' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save Personal Info'}
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Professional Details */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Briefcase className="h-4 w-4 text-neutral-900" /> Professional Details</CardTitle>
              <CardDescription>Your industry experience and background.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700">Current Company</label>
                  <input
                    placeholder="e.g. Google"
                    value={currentCompany}
                    onChange={(e) => setCurrentCompany(e.target.value)}
                    className="w-full h-11 px-4 rounded-xl border border-lpu-border text-sm focus:ring-2 focus:ring-neutral-900 focus:outline-none"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700">Current Designation</label>
                  <input
                    placeholder="e.g. Senior Software Engineer"
                    value={currentDesignation}
                    onChange={(e) => setCurrentDesignation(e.target.value)}
                    className="w-full h-11 px-4 rounded-xl border border-lpu-border text-sm focus:ring-2 focus:ring-neutral-900 focus:outline-none"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700">Years of Experience</label>
                  <input
                    type="number"
                    min={0}
                    value={yearsOfExperience}
                    onChange={(e) => setYearsOfExperience(e.target.value)}
                    className="w-full h-11 px-4 rounded-xl border border-lpu-border text-sm focus:ring-2 focus:ring-neutral-900 focus:outline-none"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700">Industry</label>
                  <input
                    placeholder="e.g. Software & Technology"
                    value={industry}
                    onChange={(e) => setIndustry(e.target.value)}
                    className="w-full h-11 px-4 rounded-xl border border-lpu-border text-sm focus:ring-2 focus:ring-neutral-900 focus:outline-none"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700">Degree at LPU</label>
                  <input
                    placeholder="e.g. B.Tech CSE"
                    value={programme}
                    onChange={(e) => setProgramme(e.target.value)}
                    className="w-full h-11 px-4 rounded-xl border border-lpu-border text-sm focus:ring-2 focus:ring-neutral-900 focus:outline-none"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700">Graduation Year</label>
                  <input
                    type="number"
                    value={graduationYear}
                    onChange={(e) => setGraduationYear(e.target.value)}
                    className="w-full h-11 px-4 rounded-xl border border-lpu-border text-sm focus:ring-2 focus:ring-neutral-900 focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-2 pt-2">
                <label className="text-sm font-medium text-gray-700">About You (Bio)</label>
                <textarea
                  rows={3}
                  placeholder="A short introduction shown on your public profile…"
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  className="w-full min-h-[90px] p-3 rounded-xl border border-lpu-border text-sm focus:ring-2 focus:ring-neutral-900 focus:outline-none resize-y"
                />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">Career Summary</label>
                <textarea
                  rows={3}
                  placeholder="Your professional journey so far…"
                  value={careerSummary}
                  onChange={(e) => setCareerSummary(e.target.value)}
                  className="w-full min-h-[90px] p-3 rounded-xl border border-lpu-border text-sm focus:ring-2 focus:ring-neutral-900 focus:outline-none resize-y"
                />
              </div>
            </CardContent>
          </Card>

          {/* Expertise & Mentoring Areas */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Award className="h-4 w-4 text-neutral-900" /> Expertise & Mentoring Areas</CardTitle>
              <CardDescription>Used by our matching engine to connect you with the right students.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">Expertise</label>
                <div className="flex flex-wrap gap-2 mb-2">
                  {expertise.map((item) => (
                    <Badge key={item} variant="secondary" className="px-3 py-1 gap-1">
                      {item}
                      <button type="button" onClick={() => setExpertise(expertise.filter((s) => s !== item))} aria-label={`Remove ${item}`}>
                        <X className="h-3 w-3" />
                      </button>
                    </Badge>
                  ))}
                  {expertise.length === 0 && <span className="text-xs text-gray-400">No expertise tags yet.</span>}
                </div>
                <input
                  placeholder="Type an expertise and press Enter…"
                  value={expertiseInput}
                  onChange={(e) => setExpertiseInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addTag();
                    }
                  }}
                  className="w-full h-11 px-4 rounded-xl border border-lpu-border text-sm focus:ring-2 focus:ring-neutral-900 focus:outline-none"
                />
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">Mentoring Areas</label>
                <div className="flex flex-wrap gap-2">
                  {['Software Development', 'System Design', 'AI/ML & Data Science', 'Product Management', 'UI/UX Design', 'Resume Review', 'Interview Prep', 'Career Transition', 'Higher Studies', 'Competitive Programming'].map((area) => {
                    const selected = mentoringAreas.includes(area);
                    return (
                      <button
                        key={area}
                        type="button"
                        onClick={() =>
                          setMentoringAreas(selected ? mentoringAreas.filter((a) => a !== area) : [...mentoringAreas, area])
                        }
                        className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-all ${
                          selected
                            ? 'bg-neutral-900 text-white border-neutral-900'
                            : 'bg-white text-gray-700 border-gray-200 hover:border-neutral-400 hover:text-neutral-900'
                        }`}
                      >
                        {area}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-2 text-right">
                <Button onClick={handleSaveProfessional} disabled={savingSection === 'professional'} className="bg-neutral-900 hover:bg-neutral-800 text-white rounded-xl">
                  {savingSection === 'professional' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save Professional Profile'}
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Kudos received (Programme Slice 5, 2026-11-30): from
              GET /mentors/me/kudos — every kudos on this profile,
              hidden ones included and marked. Hide/unhide is the
              mentor's moderation switch; hidden kudos never render
              on the public or in-app profile. */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Heart className="h-4 w-4 text-neutral-900" /> Kudos Received</CardTitle>
              <CardDescription>Thank-yous from students you have mentored. Hide any you don’t want shown.</CardDescription>
            </CardHeader>
            <CardContent>
              {myKudos.length === 0 ? (
                <p className="text-sm text-lpu-text-muted">
                  No kudos yet — when a student you mentor leaves one, it will appear here and on your public profile.
                </p>
              ) : (
                <ul className="space-y-4">
                  {myKudos.map((k: any) => (
                    <li key={k.id} className="flex items-start justify-between gap-3 border-l-2 border-neutral-200 pl-4">
                      <div className="min-w-0">
                        <p className={`text-sm leading-relaxed ${k.hidden ? 'text-neutral-400' : 'text-neutral-700'}`}>
                          “{k.text}”
                        </p>
                        <p className="mt-1 text-xs text-lpu-text-muted">
                          — {k.studentName}
                          {k.hidden ? ' · hidden from your profiles' : ''}
                        </p>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleToggleKudosHidden(k)}
                        disabled={kudosBusyId === String(k.id)}
                        className="shrink-0 rounded-xl"
                      >
                        {k.hidden ? (
                          <><Eye className="h-3.5 w-3.5 mr-1.5" /> Unhide</>
                        ) : (
                          <><EyeOff className="h-3.5 w-3.5 mr-1.5" /> Hide</>
                        )}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
