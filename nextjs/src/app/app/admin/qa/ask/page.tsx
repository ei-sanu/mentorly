'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { HelpCircle, ArrowLeft } from 'lucide-react';
import { qaService } from '@/services/api';
import { useUser } from '@/lib/mock-auth';
import { PageHeader } from '@/components/dashboard/page-primitives';

// ─── Ask a question (Programme Slice 6, 2026-11-30) ──────────────────────
// The board's ask form. Client validation mirrors the backend's
// CreateQuestionDto + qaService normalisation EXACTLY — title
// required and non-blank, at most 200 characters; body required
// and non-blank, at most 5000; at most 3 tags, each at most 24
// characters, trimmed, lowercased, and de-duplicated — and the
// backend re-checks every one of them; its refusal text is shown
// verbatim. On success the page opens the new question.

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

/** The same tag normalisation the backend applies — shown live as chips. */
function normaliseTags(raw: string): string[] {
  const out: string[] = [];
  for (const piece of raw.split(',')) {
    const tag = piece.trim().toLowerCase();
    if (tag && !out.includes(tag)) out.push(tag);
  }
  return out;
}

export default function QaAskPage() {
  const { user } = useUser();
  const router = useRouter();
  const roleBase = roleBaseFor(user?.role);

  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [tagsRaw, setTagsRaw] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const tags = normaliseTags(tagsRaw);

  const handleSubmit = async () => {
    // Client-side mirror of the DTO + service rules; the backend
    // re-checks every one of them.
    const trimmedTitle = title.trim();
    if (!/\S/.test(trimmedTitle)) return setFormError('Give your question a title.');
    if (trimmedTitle.length > 200) return setFormError('The title can be at most 200 characters.');
    if (!/\S/.test(body)) return setFormError('Write the question itself — a sentence or two of detail helps people answer well.');
    if (body.length > 5000) return setFormError('The question can be at most 5000 characters.');
    if (tags.length > 3) return setFormError('At most 3 tags — keep the three that fit best.');
    if (tags.some((t) => t.length > 24)) return setFormError('Each tag can be at most 24 characters.');

    setFormError(null);
    setSubmitting(true);
    try {
      const res: any = await qaService.createQuestion({
        title: trimmedTitle,
        body: body.trim(),
        ...(tags.length > 0 ? { tags } : {}),
      });
      const created = res?.data ?? res;
      if (created?.id) {
        router.push(`${roleBase}/${created.id}`);
      } else {
        router.push(roleBase);
      }
    } catch (err: any) {
      setFormError(err?.message || 'Failed to post your question. Please try again.');
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6 pb-10">
      <PageHeader
        title="Ask a question"
        description="Post it in your own words — anyone on Mentorly can answer, and you'll be notified when they do."
        icon={HelpCircle}
        actions={
          <Link href={roleBase}>
            <Button variant="outline" size="sm" className="rounded-xl">
              <ArrowLeft className="h-4 w-4 mr-2" /> Back to the board
            </Button>
          </Link>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle>Your question</CardTitle>
          <CardDescription>
            A clear title and a little detail get better answers. You can add up to 3 tags,
            separated by commas.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-neutral-700">Title</label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="How do I prepare for system design interviews?"
              maxLength={220}
              className="rounded-xl"
            />
            <p className="text-xs text-neutral-400">{title.trim().length}/200</p>
          </div>

          <div className="space-y-1.5">
            <label className="text-sm font-medium text-neutral-700">Details</label>
            <Textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="What have you tried, what are you stuck on, what would a good answer cover?"
              rows={7}
              maxLength={5100}
              className="rounded-xl"
            />
            <p className="text-xs text-neutral-400">{body.length}/5000</p>
          </div>

          <div className="space-y-1.5">
            <label className="text-sm font-medium text-neutral-700">Tags (optional)</label>
            <Input
              value={tagsRaw}
              onChange={(e) => setTagsRaw(e.target.value)}
              placeholder="interviews, system-design, internships"
              className="rounded-xl"
            />
            {tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {tags.map((t) => (
                  <Badge key={t} variant="outline" className="bg-white text-neutral-500 border-neutral-200">
                    {t}
                  </Badge>
                ))}
              </div>
            )}
          </div>

          {formError && <p className="text-sm text-red-500">{formError}</p>}

          <div className="flex items-center gap-2 pt-1">
            <Button
              onClick={handleSubmit}
              disabled={submitting}
              className="rounded-xl bg-neutral-900 text-white hover:bg-neutral-800"
            >
              {submitting ? 'Posting…' : 'Post question'}
            </Button>
            <Link href={roleBase}>
              <Button variant="ghost" className="rounded-xl">
                Cancel
              </Button>
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
