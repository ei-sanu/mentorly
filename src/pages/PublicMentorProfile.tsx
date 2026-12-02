'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { LandingHeader } from '@/components/layout/landing-header';
import { LandingFooter } from '@/components/layout/landing-footer';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { InitialsAvatar } from '@/components/ui/initials-avatar';
import { Briefcase, GraduationCap, Heart, Star, Users } from 'lucide-react';
import { publicProfilesService } from '@/services/api';

// ─── Public mentor profile (Programme Slice 5, 2026-11-30) ─────────────
// The shareable, NO-LOGIN mentor page: /mentors/<mentor profile
// id>. It renders exactly what GET /public/mentors/:id returns —
// a strict whitelist built by the backend from what the mentor
// already shows in-app (name, headline, company, industry,
// expertise, mentoring areas, bio, career summary) plus real
// aggregates computed from platform data (mentorship counts,
// student feedback received, and — only when at least three real
// request decisions are on the audit record — a response-time
// line) and the mentor's visible kudos. No email, phone number,
// or account identifier exists anywhere in that payload, and
// this page asks for nothing else. When the mentor has turned
// their profile visibility off, the backend returns only
// { id, isPublic: false } and this page shows the honest
// not-public state below — not a scrap of the profile.

export default function PublicMentorProfile() {
  const params = useParams();
  const mentorId = typeof (params as any)?.mentorId === 'string' ? (params as any).mentorId : '';
  const [profile, setProfile] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setNotFound(false);
      if (!mentorId) {
        setNotFound(true);
        setLoading(false);
        return;
      }
      try {
        const res: any = await publicProfilesService.getMentor(mentorId);
        if (!cancelled) setProfile(res?.data ?? res);
      } catch {
        if (!cancelled) setNotFound(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [mentorId]);

  const shell = (children: React.ReactNode) => (
    <div className="glass-theme app-shell relative flex min-h-screen flex-col">
      <div className="relative">
        <LandingHeader />
      </div>
      <main className="relative flex-1 container mx-auto max-w-3xl px-4 py-12 md:px-8">{children}</main>
      <LandingFooter />
    </div>
  );

  if (loading) {
    return shell(
      <div className="space-y-6">
        <div className="h-8 w-56 animate-pulse rounded bg-gray-100" />
        <Card className="animate-pulse bg-gray-50">
          <CardContent className="h-80" />
        </Card>
      </div>,
    );
  }

  if (notFound || !profile) {
    return shell(
      <Card className="flex flex-col items-center justify-center py-16 text-center">
        <h1 className="text-xl font-semibold text-neutral-900">Mentor not found</h1>
        <p className="mt-2 max-w-sm text-sm text-neutral-500">
          This profile link doesn&rsquo;t point at a Mentorly mentor. It may have been copied incompletely.
        </p>
        <Link href="/" className="mt-6 text-sm font-medium text-neutral-900 underline underline-offset-4">
          Go to Mentorly
        </Link>
      </Card>,
    );
  }

  if (profile.isPublic === false) {
    return shell(
      <Card className="flex flex-col items-center justify-center py-16 text-center">
        <h1 className="text-xl font-semibold text-neutral-900">This profile isn&rsquo;t public</h1>
        <p className="mt-2 max-w-sm text-sm text-neutral-500">
          This mentor hasn&rsquo;t made their profile public, so there&rsquo;s nothing to show here. Students on
          Mentorly can still find and request them inside the platform.
        </p>
        <Link href="/" className="mt-6 text-sm font-medium text-neutral-900 underline underline-offset-4">
          Go to Mentorly
        </Link>
      </Card>,
    );
  }

  const name = [profile.firstName, profile.lastName].filter(Boolean).join(' ');
  const expertise: string[] = Array.isArray(profile.expertise) ? profile.expertise : [];
  const areas: string[] = Array.isArray(profile.mentoringAreas) ? profile.mentoringAreas : [];
  const kudos: any[] = Array.isArray(profile.kudos) ? profile.kudos : [];
  const metaParts = [
    profile.yearsOfExperience > 0 ? `${profile.yearsOfExperience}y experience` : null,
    profile.programme || null,
    profile.graduationYear ? `Class of ${profile.graduationYear}` : null,
  ].filter(Boolean);

  return shell(
    <div className="space-y-6">
      <Card className="overflow-hidden">
        <CardContent className="p-6 sm:p-8">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-start">
            {profile.avatar ? (
              <img
                src={profile.avatar}
                alt={name}
                className="h-24 w-24 shrink-0 rounded-full border border-gray-100 object-cover"
              />
            ) : (
              <InitialsAvatar
                firstName={profile.firstName || ''}
                lastName={profile.lastName || ''}
                className="h-24 w-24 shrink-0 border border-gray-100 bg-neutral-100 text-2xl font-bold text-neutral-900"
              />
            )}
            <div className="min-w-0 flex-1">
              <h1 className="text-3xl font-bold tracking-tight text-neutral-900">{name}</h1>
              {(profile.headline || profile.company) && (
                <p className="mt-1 flex items-center gap-1.5 text-sm text-neutral-500">
                  <Briefcase className="h-4 w-4 shrink-0" />
                  {[profile.headline, profile.company].filter(Boolean).join(' at ')}
                </p>
              )}
              {metaParts.length > 0 && (
                <p className="mt-1 flex items-center gap-1.5 text-sm text-neutral-400">
                  <GraduationCap className="h-4 w-4 shrink-0" />
                  {metaParts.join(' • ')}
                </p>
              )}
              <div className="mt-4 flex flex-wrap items-center gap-2">
                {profile.industry && <Badge variant="secondary">{profile.industry}</Badge>}
                {profile.acceptingMentees ? (
                  <Badge variant="outline" className="border-emerald-200 bg-emerald-50 text-emerald-700">
                    Accepting mentees
                    {typeof profile.slotsLeft === 'number' ? ` · ${profile.slotsLeft} slot${profile.slotsLeft === 1 ? '' : 's'} left` : ''}
                  </Badge>
                ) : (
                  <Badge variant="outline">Not accepting new mentees right now</Badge>
                )}
              </div>
              {profile.responseBadge && (
                <p className="mt-3 text-sm font-medium text-neutral-600">{profile.responseBadge}</p>
              )}
            </div>
          </div>

          {(typeof profile.mentorshipsCount === 'number' || profile.feedbackReceived) && (
            <div className="mt-8 grid grid-cols-2 gap-4 border-t border-gray-100 pt-6 sm:grid-cols-3">
              <div>
                <p className="flex items-center gap-1.5 text-2xl font-bold text-neutral-900">
                  <Users className="h-5 w-5 text-neutral-400" />
                  {profile.mentorshipsCount ?? 0}
                </p>
                <p className="mt-0.5 text-xs text-neutral-500">
                  mentorships{typeof profile.completedMentorshipsCount === 'number' ? ` · ${profile.completedMentorshipsCount} completed` : ''}
                </p>
              </div>
              {profile.feedbackReceived && (
                <div>
                  <p className="flex items-center gap-1.5 text-2xl font-bold text-neutral-900">
                    <Star className="h-5 w-5 text-neutral-400" />
                    {profile.feedbackReceived.averageRating != null ? profile.feedbackReceived.averageRating : '—'}
                  </p>
                  <p className="mt-0.5 text-xs text-neutral-500">
                    from {profile.feedbackReceived.count} student feedback{profile.feedbackReceived.count === 1 ? '' : 's'}
                  </p>
                </div>
              )}
            </div>
          )}

          {profile.bio && (
            <div className="mt-8">
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-neutral-400">About</h2>
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-neutral-700">{profile.bio}</p>
            </div>
          )}

          {profile.careerSummary && (
            <div className="mt-8">
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-neutral-400">Career</h2>
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-neutral-700">{profile.careerSummary}</p>
            </div>
          )}

          {expertise.length > 0 && (
            <div className="mt-8">
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-neutral-400">Expertise</h2>
              <div className="flex flex-wrap gap-1.5">
                {expertise.map((skill: string) => (
                  <Badge key={skill} variant="secondary">
                    {skill}
                  </Badge>
                ))}
              </div>
            </div>
          )}

          {areas.length > 0 && (
            <div className="mt-8">
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-neutral-400">
                Mentoring areas
              </h2>
              <div className="flex flex-wrap gap-1.5">
                {areas.map((area: string) => (
                  <Badge key={area} variant="outline">
                    {area}
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {kudos.length > 0 && (
        <Card>
          <CardContent className="p-6 sm:p-8">
            <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-neutral-500">
              <Heart className="h-4 w-4" /> Kudos from students
            </h2>
            <ul className="mt-4 space-y-4">
              {kudos.map((k: any) => (
                <li key={k.id} className="border-l-2 border-neutral-200 pl-4">
                  <p className="text-sm leading-relaxed text-neutral-700">“{k.text}”</p>
                  <p className="mt-1 text-xs text-neutral-400">— {k.studentName}</p>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <p className="text-center text-xs text-neutral-400">
        {name} mentors on Mentorly. Students can request mentorship inside the platform.
      </p>
    </div>,
  );
}
