'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ThemedRefreshButton } from '@/components/ui/themed-refresh-button';
import { Badge } from '@/components/ui/badge';
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, AlertCircle, Trash2, Pencil, PenLine, StickyNote, X } from 'lucide-react';
import { calendarNotesService } from '@/services/api';
import type { CalendarNote } from '@/types';
import { useRoleGuard } from '@/lib/use-role-guard';
import { PageHeader, PageLoader, PageError } from '@/components/dashboard/page-primitives';
import { getIndianHoliday, getIndianHolidaysForMonth, type IndianHoliday } from '@/lib/indian-holidays-2026';
import {
  buildMonthGrid,
  monthKey,
  todayKey,
  parseDayKey,
  formatDayLabel,
  formatMonthTitle,
  formatShortDate,
  addMonths,
  type CalendarDayCell,
} from '@/lib/calendar-utils';

// ─── Calendar (Item 5, 2026-11-20) ──────────────────────────────────────────
// A real working calendar for BOTH roles (student + mentor — same page,
// same route shape under each role). Month view with prev/next + "Today",
// click a day to see/add notes for that day. Notes are personal: the
// backend scopes every read/write to the signed-in user, so a note is
// never shared and deleting one removes it for real.
//
// Journal popup (2026-11-30): clicking a day cell selects the day AND
// opens its journal page — a paper sheet layered over two offset
// sheets, unfolding with a folded-page animation. The day's notes are
// read as pages (prev/next when there are several); clicking a page
// edits that note inside the popup, and double-clicking a day cell
// opens the popup straight in the new-note editor. The side panel is
// now only a summary of the selected day — the popup is the single
// editing surface, and it uses the same calendarNotesService calls as
// the panel form always did (no new data path).
//
// Holidays are the Indian gazetted holidays for 2026 (see
// src/lib/indian-holidays-2026.ts for the verified source). The three
// national holidays carry a "National Holiday" label; the other
// gazetted days are "Public Holiday". Leave is NOT shown here —
// leave → calendar sync was deliberately left out of the Nov 20 bundle.

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function holidayLabel(holiday: IndianHoliday): string {
  return holiday.kind === 'national' ? 'National Holiday' : 'Public Holiday';
}

const MONTH_NAMES_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const WEEKDAY_NAMES_LONG = [
  'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday',
];

function ordinalSuffix(day: number): string {
  if (day >= 11 && day <= 13) return 'th';
  switch (day % 10) {
    case 1: return 'st';
    case 2: return 'nd';
    case 3: return 'rd';
    default: return 'th';
  }
}

/** Journal page header date, e.g. "1st December, 2026". */
function formatJournalDate(date: string): string {
  const parsed = parseDayKey(date);
  if (!parsed) return formatDayLabel(date);
  return `${parsed.day}${ordinalSuffix(parsed.day)} ${MONTH_NAMES_LONG[parsed.month]}, ${parsed.year}`;
}

/** Full weekday name for a day key, e.g. "Wednesday". */
function formatWeekdayLong(date: string): string {
  const parsed = parseDayKey(date);
  if (!parsed) return '';
  return WEEKDAY_NAMES_LONG[new Date(parsed.year, parsed.month, parsed.day).getDay()];
}

// Folded-page open animation for the journal popup. The keyframes only
// declare their folded `from` state and settle into the element's
// natural styles. `prefers-reduced-motion` disables every animation —
// the popup then opens and closes instantly.
const JOURNAL_CSS = `
.journal-backdrop { animation: journal-fade-in 200ms ease-out both; }
.journal-sheet { transform-origin: 0% 50%; animation: journal-unfold 560ms cubic-bezier(0.22, 0.9, 0.28, 1) both; }
.journal-sheet-back-a { animation: journal-settle-a 620ms ease-out both; }
.journal-sheet-back-b { animation: journal-settle-b 620ms 40ms ease-out both; }
@keyframes journal-fade-in { from { opacity: 0; } }
@keyframes journal-unfold { from { transform: perspective(1100px) rotateY(-56deg) rotateX(4deg) scale(0.96); opacity: 0; } }
@keyframes journal-settle-a { from { transform: rotate(4.5deg) translate(10px, 6px); } }
@keyframes journal-settle-b { from { transform: rotate(-5deg) translate(-11px, 6px); } }
@media (prefers-reduced-motion: reduce) {
  .journal-backdrop, .journal-sheet, .journal-sheet-back-a, .journal-sheet-back-b { animation: none !important; }
}
`;

export default function CalendarPage() {
  const { allowed } = useRoleGuard(['STUDENT', 'MENTOR']);

  const today = todayKey();
  const todayParts = parseDayKey(today) ?? { year: 2026, month: 10, day: 20 };
  const [year, setYear] = useState(todayParts.year);
  const [month, setMonth] = useState(todayParts.month); // 0-based
  const [notes, setNotes] = useState<CalendarNote[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // The day the side panel is showing (defaults to today).
  const [selectedDate, setSelectedDate] = useState(today);

  // Add/edit form for the selected day.
  const [noteTitle, setNoteTitle] = useState('');
  const [noteText, setNoteText] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Journal popup (2026-11-30): 'page' reads the day's notes as journal
  // pages, 'editor' writes in the same sheet. The draft lives in the
  // same form state above.
  const [journalOpen, setJournalOpen] = useState(false);
  const [journalView, setJournalView] = useState<'page' | 'editor'>('page');
  const [pageIndex, setPageIndex] = useState(0);
  // After a save + reload, land on the saved note's page (an edit keeps
  // its id; a create lands on the last page for the day).
  const pendingPageRef = useRef<string | 'last' | null>(null);
  const noteTextRef = useRef<HTMLTextAreaElement>(null);

  const load = useCallback(async (loadYear: number, loadMonth: number) => {
    setLoading(true);
    setError(null);
    try {
      const monthNotes = await calendarNotesService.getNotes(monthKey(loadYear, loadMonth));
      setNotes(Array.isArray(monthNotes) ? monthNotes : []);
    } catch (err: any) {
      setError(err.message || 'Could not load your notes.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (allowed) load(year, month);
  }, [allowed, year, month, load]);

  const grid = buildMonthGrid(year, month);
  const monthHolidays = getIndianHolidaysForMonth(monthKey(year, month));
  const selectedHoliday = getIndianHoliday(selectedDate);

  const notesByDate = useMemo(() => {
    const grouped: Record<string, CalendarNote[]> = {};
    for (const note of notes) {
      (grouped[note.date] ??= []).push(note);
    }
    return grouped;
  }, [notes]);

  const selectedNotes = notesByDate[selectedDate] ?? [];

  // The journal page currently on top of the stack.
  const currentNote =
    selectedNotes.length > 0
      ? selectedNotes[Math.min(pageIndex, selectedNotes.length - 1)]
      : null;

  const showMonth = (nextYear: number, nextMonth: number, selectDate: string) => {
    // Moving to a different day discards an unsaved editor draft — the
    // draft belonged to the day the editor was opened on. The journal
    // popup itself stays open and swaps to the new day's pages.
    if (selectDate !== selectedDate) {
      if (journalView === 'editor') {
        resetForm();
        setJournalView('page');
      }
      setPageIndex(0);
    }
    setYear(nextYear);
    setMonth(nextMonth);
    setSelectedDate(selectDate);
  };

  const goToPreviousMonth = () => {
    const { year: nextYear, month: nextMonth } = addMonths(year, month, -1);
    showMonth(nextYear, nextMonth, monthKey(nextYear, nextMonth) + '-01');
  };

  const goToNextMonth = () => {
    const { year: nextYear, month: nextMonth } = addMonths(year, month, 1);
    showMonth(nextYear, nextMonth, monthKey(nextYear, nextMonth) + '-01');
  };

  const goToToday = () => {
    const parts = parseDayKey(todayKey());
    if (!parts) return;
    showMonth(parts.year, parts.month, todayKey());
  };

  const selectDay = (cell: CalendarDayCell) => {
    const parts = parseDayKey(cell.date);
    if (!parts) return;
    // Clicking a borrowed day from the next/previous month jumps there.
    showMonth(parts.year, parts.month, cell.date);
  };

  const resetForm = () => {
    setNoteTitle('');
    setNoteText('');
    setEditingId(null);
    setFormError(null);
  };

  const startEdit = (note: CalendarNote) => {
    setEditingId(note.id);
    setNoteTitle(note.title || '');
    setNoteText(note.text);
    setFormError(null);
    setJournalView('editor');
  };

  // Single-click entry point: select the day, then open its journal
  // popup on the first page.
  const openJournal = (cell: CalendarDayCell) => {
    selectDay(cell);
    setPageIndex(0);
    setJournalView('page');
    setJournalOpen(true);
  };

  // Double-click entry point: open the popup straight in the new-note
  // editor for the clicked day.
  const openJournalEditor = (cell: CalendarDayCell) => {
    selectDay(cell);
    resetForm();
    setJournalView('editor');
    setJournalOpen(true);
  };

  // "Write a note" inside the popup: a fresh editor in the same sheet.
  const openNewNote = () => {
    resetForm();
    setJournalView('editor');
  };

  const closeJournal = () => {
    setJournalOpen(false);
    if (journalView === 'editor') {
      resetForm();
      setJournalView('page');
    }
  };

  const goToPrevPage = () => setPageIndex((i) => Math.max(0, i - 1));
  const goToNextPage = () =>
    setPageIndex((i) => Math.min(selectedNotes.length - 1, i + 1));

  const handleSaveNote = async () => {
    if (!noteText.trim()) {
      setFormError('Write something for the note first.');
      return;
    }
    setSaving(true);
    setFormError(null);
    const savedId = editingId;
    try {
      if (editingId) {
        await calendarNotesService.updateNote(editingId, {
          title: noteTitle.trim(),
          text: noteText.trim(),
        });
      } else {
        await calendarNotesService.createNote({
          date: selectedDate,
          ...(noteTitle.trim() ? { title: noteTitle.trim() } : {}),
          text: noteText.trim(),
        });
      }
      resetForm();
      setJournalView('page');
      // After the reload below, land on the saved note's page.
      pendingPageRef.current = savedId ?? 'last';
      await load(year, month);
    } catch (err: any) {
      setFormError(err.message || 'Could not save this note.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    setDeletingId(noteId);
    try {
      await calendarNotesService.deleteNote(noteId);
      if (editingId === noteId) {
        resetForm();
        setJournalView('page');
      }
      await load(year, month);
    } catch (err: any) {
      setFormError(err.message || 'Could not delete this note.');
    } finally {
      setDeletingId(null);
    }
  };

  // Focus the note field whenever the popup's editor opens or switches
  // target.
  useEffect(() => {
    if (journalOpen && journalView === 'editor') noteTextRef.current?.focus();
  }, [journalOpen, journalView, selectedDate, editingId]);

  // Escape closes the popup without saving an open draft.
  useEffect(() => {
    if (!journalOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeJournal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [journalOpen, journalView]);

  // After a save reloads the month, land on the saved note's page.
  useEffect(() => {
    const pending = pendingPageRef.current;
    if (!pending) return;
    const dayNotes = notesByDate[selectedDate] ?? [];
    if (dayNotes.length === 0) return;
    pendingPageRef.current = null;
    if (pending === 'last') {
      setPageIndex(dayNotes.length - 1);
    } else {
      const idx = dayNotes.findIndex((n) => n.id === pending);
      setPageIndex(idx >= 0 ? idx : 0);
    }
  }, [notes, selectedDate, notesByDate]);

  // Keep the page index inside the day's notes when the list shrinks
  // (e.g. after a delete).
  useEffect(() => {
    if (pageIndex > selectedNotes.length - 1) {
      setPageIndex(Math.max(0, selectedNotes.length - 1));
    }
  }, [pageIndex, selectedNotes.length]);

  // After every hook above: the guard renders its loader instead of the page.
  if (!allowed) return <PageLoader message="Verifying access…" />;

  return (
    <div className="space-y-6 pb-10">
      <PageHeader
        title="Calendar"
        description="Your personal notes, month by month. Indian national and gazetted holidays for 2026 are marked."
        icon={CalendarIcon}
        actions={
          <>
            <Button variant="outline" onClick={goToToday} size="sm" className="rounded-xl">
              Today
            </Button>
            <ThemedRefreshButton onClick={() => load(year, month)} refreshing={loading} />
          </>
        }
      />

      {error && (
        <PageError message={error} onRetry={() => load(year, month)} />
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <Card>
            <CardHeader className="pb-4">
              <div className="flex items-center justify-between gap-2">
                <Button variant="ghost" size="sm" onClick={goToPreviousMonth} aria-label="Previous month" className="rounded-xl">
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <CardTitle className="text-center text-lg">{formatMonthTitle(year, month)}</CardTitle>
                <Button variant="ghost" size="sm" onClick={goToNextMonth} aria-label="Next month" className="rounded-xl">
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {loading ? (
                <PageLoader message="Loading your notes…" />
              ) : (
                <>
                  <div className="grid grid-cols-7 gap-1" role="row">
                    {WEEKDAY_NAMES.map((name) => (
                      <div key={name} className="pb-1 text-center text-[11px] font-medium uppercase tracking-wider text-neutral-400">
                        {name}
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-7 gap-1">
                    {grid.map((cell) => {
                      const holiday = cell.inMonth ? getIndianHoliday(cell.date) : undefined;
                      const dayNotes = cell.inMonth ? notesByDate[cell.date] ?? [] : [];
                      const isToday = cell.date === today;
                      const isSelected = cell.date === selectedDate;
                      return (
                        <button
                          key={cell.date}
                          type="button"
                          onClick={() => openJournal(cell)}
                          onDoubleClick={() => openJournalEditor(cell)}
                          title="Click to open this day's page — double-click to write a note"
                          aria-label={`${formatDayLabel(cell.date)}${holiday ? `, ${holiday.name}` : ''}${dayNotes.length > 0 ? `, ${dayNotes.length} note${dayNotes.length === 1 ? '' : 's'}` : ''}`}
                          aria-pressed={isSelected}
                          className={
                            'flex min-h-[64px] flex-col items-start gap-0.5 rounded-lg border p-1.5 text-left sm:min-h-[76px] sm:p-2 ' +
                            (isSelected
                              ? 'border-neutral-900 bg-neutral-900 text-white'
                              : 'border-gray-100 bg-white text-neutral-900 hover:border-neutral-300') +
                            (isToday && !isSelected ? ' ring-2 ring-coral' : '') +
                            (!cell.inMonth ? ' opacity-40' : '')
                          }
                        >
                          <span className="text-sm font-medium leading-none">{cell.day}</span>
                          {holiday && (
                            <span className="mt-1 flex min-w-0 items-center gap-1">
                              <span
                                className={'h-1.5 w-1.5 shrink-0 rounded-full ' + (holiday.kind === 'national' ? 'bg-amber-500' : 'bg-blue-500')}
                                aria-hidden="true"
                              />
                              <span
                                className={
                                  'hidden min-w-0 truncate text-[10px] leading-tight sm:block ' +
                                  (isSelected ? 'text-white' : holiday.kind === 'national' ? 'text-amber-700' : 'text-blue-700')
                                }
                              >
                                {holiday.name}
                              </span>
                            </span>
                          )}
                          {dayNotes.length > 0 && (
                            <span className="mt-auto flex min-w-0 items-center gap-1 pt-1">
                              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
                              <span className={'hidden min-w-0 truncate text-[10px] leading-tight sm:block ' + (isSelected ? 'text-emerald-300' : 'text-emerald-700')}>
                                {dayNotes.length} note{dayNotes.length === 1 ? '' : 's'}
                              </span>
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-gray-100 pt-3 text-xs text-lpu-text-secondary">
                    <span className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden="true" /> National holiday
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-blue-500" aria-hidden="true" /> Public holiday
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" /> Your note
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full ring-2 ring-coral" aria-hidden="true" /> Today
                    </span>
                    <span className="flex items-center gap-1.5">
                      <PenLine className="h-3.5 w-3.5" aria-hidden="true" /> Click a day to open its page · double-click to write a note
                    </span>
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          {monthHolidays.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Holidays in {formatMonthTitle(year, month)}</CardTitle>
                <CardDescription>Indian national and gazetted holidays, 2026.</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-2">
                  {monthHolidays.map((holiday) => (
                    <button
                      key={holiday.date}
                      type="button"
                      onClick={() => {
                        const parts = parseDayKey(holiday.date);
                        if (parts) showMonth(parts.year, parts.month, holiday.date);
                      }}
                      className="flex w-full items-center gap-3 rounded-xl border border-gray-100 p-3 text-left hover:border-neutral-300"
                    >
                      <div className="flex h-10 w-10 shrink-0 flex-col items-center justify-center rounded-lg bg-gray-50">
                        <span className="text-[10px] uppercase text-lpu-text-muted">
                          {new Date(holiday.date + 'T00:00:00').toLocaleDateString([], { month: 'short' })}
                        </span>
                        <span className="text-sm font-bold leading-none">{holiday.date.slice(8, 10)}</span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{holiday.name}</p>
                        <p className="text-xs text-lpu-text-secondary">
                          {formatShortDate(holiday.date)}
                          {holiday.tentative ? ' · date may move (moon sighting)' : ''}
                        </p>
                      </div>
                      <Badge
                        variant="outline"
                        className={holiday.kind === 'national' ? 'bg-amber-50 text-amber-700 border-amber-200' : 'bg-blue-50 text-blue-700 border-blue-200'}
                      >
                        {holidayLabel(holiday)}
                      </Badge>
                    </button>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}
        </div>

        <div className="glass-thin h-fit rounded-[36px] p-6 lg:sticky lg:top-20">
          <div className="flex items-start gap-4">
            <div
              className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-white shadow-[0_12px_32px_-12px_rgba(23,23,23,0.35)]"
              aria-hidden="true"
            >
              <StickyNote className="h-6 w-6 text-neutral-900" />
            </div>
            <div className="min-w-0 flex-1 pt-1">
              <h3 className="text-lg font-medium leading-snug text-neutral-900">{formatDayLabel(selectedDate)}</h3>
              <p className="mt-0.5 text-sm text-neutral-500">
                {selectedNotes.length} note{selectedNotes.length === 1 ? '' : 's'} on this day
              </p>
            </div>
          </div>
          <div className="mt-5 space-y-4">
            {selectedHoliday && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                <StickyNote className="h-4 w-4 shrink-0 mt-0.5" />
                <span>
                  <strong>{holidayLabel(selectedHoliday)}:</strong> {selectedHoliday.name}
                  {selectedHoliday.tentative ? ' (date may move — moon sighting)' : ''}
                </span>
              </div>
            )}
            <p className="text-sm leading-relaxed text-neutral-500">
              Click a date to open its page — double-click to write a note for it. Your notes stay private to you.
            </p>
          </div>
        </div>
      </div>

      {journalOpen && (
        <div
          className="journal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-neutral-950/40 p-4"
          onClick={closeJournal}
          role="dialog"
          aria-modal="true"
          aria-label={`Journal page for ${formatDayLabel(selectedDate)}`}
        >
          <style>{JOURNAL_CSS}</style>
          <div className="relative w-full max-w-[420px]" onClick={(event) => event.stopPropagation()}>
            <div
              aria-hidden="true"
              className="journal-sheet-back-a absolute inset-0 translate-x-[3px] translate-y-[2px] rotate-[1.4deg] rounded-[26px] bg-stone-warm shadow-[0_24px_60px_-24px_rgba(23,23,23,0.4)]"
            />
            <div
              aria-hidden="true"
              className="journal-sheet-back-b absolute inset-0 -translate-x-[3px] translate-y-[1px] -rotate-[1.8deg] rounded-[26px] bg-stone-deep shadow-[0_24px_60px_-24px_rgba(23,23,23,0.4)]"
            />
            <div className="journal-sheet relative max-h-[84vh] overflow-y-auto rounded-[26px] bg-paper p-7 shadow-[0_32px_80px_-24px_rgba(23,23,23,0.5)] sm:p-8">
              <button
                type="button"
                onClick={closeJournal}
                aria-label="Close journal page"
                className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full text-neutral-400 transition hover:bg-white hover:text-neutral-900"
              >
                <X className="h-5 w-5" />
              </button>
              <div className="flex items-baseline justify-between gap-3 pr-9 text-[13px] text-neutral-500">
                <span>{formatJournalDate(selectedDate)}</span>
                <span>{formatWeekdayLong(selectedDate)}</span>
              </div>

              {formError && (
                <div className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              {journalView === 'editor' ? (
                <div className="mt-5">
                  <h4 className="text-xl font-medium leading-snug text-neutral-900">
                    {editingId ? 'Edit note' : 'New note'}
                  </h4>
                  <label className="mt-4 block">
                    <span className="mb-1 block text-xs font-medium text-neutral-400">Title (optional)</span>
                    <input
                      type="text"
                      value={noteTitle}
                      maxLength={100}
                      onChange={(e) => setNoteTitle(e.target.value)}
                      placeholder="e.g. Mentorship prep"
                      className="h-10 w-full rounded-xl border border-neutral-200 bg-white px-3 text-sm placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-coral"
                    />
                  </label>
                  <label className="mt-3 block">
                    <span className="mb-1 block text-xs font-medium text-neutral-400">Note</span>
                    <textarea
                      ref={noteTextRef}
                      value={noteText}
                      maxLength={2000}
                      rows={6}
                      onChange={(e) => setNoteText(e.target.value)}
                      placeholder="Write a note for this day…"
                      className="w-full rounded-xl border border-neutral-200 bg-white px-3 py-2 text-[15px] leading-relaxed placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-coral"
                    />
                  </label>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button onClick={handleSaveNote} disabled={saving} className="flex-1 rounded-full">
                      {saving ? 'Saving…' : editingId ? 'Save changes' : 'Add note'}
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => {
                        resetForm();
                        setJournalView('page');
                      }}
                      disabled={saving}
                      className="rounded-full bg-white"
                    >
                      Cancel
                    </Button>
                    {editingId && (
                      <Button
                        variant="outline"
                        onClick={() => handleDeleteNote(editingId)}
                        disabled={deletingId === editingId}
                        className="gap-1.5 rounded-full bg-white"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        {deletingId === editingId ? 'Deleting…' : 'Delete'}
                      </Button>
                    )}
                  </div>
                </div>
              ) : loading ? (
                <div className="mt-5">
                  <PageLoader message="Loading notes…" />
                </div>
              ) : currentNote ? (
                <>
                  <div className="mt-5 cursor-pointer" onClick={() => startEdit(currentNote)} title="Click to edit this note">
                    <h4
                      className={
                        'text-xl font-medium leading-snug ' +
                        (currentNote.title ? 'text-neutral-900' : 'italic text-neutral-400')
                      }
                    >
                      {currentNote.title || 'Untitled note'}
                    </h4>
                    <p className="mt-3 whitespace-pre-wrap text-[15px] leading-relaxed text-neutral-600">{currentNote.text}</p>
                  </div>
                  <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-neutral-200/80 pt-4">
                    <Button variant="outline" size="sm" onClick={() => startEdit(currentNote)} className="gap-1.5 rounded-full bg-white">
                      <Pencil className="h-3.5 w-3.5" /> Edit
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleDeleteNote(currentNote.id)}
                      disabled={deletingId === currentNote.id}
                      className="gap-1.5 rounded-full bg-white"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {deletingId === currentNote.id ? 'Deleting…' : 'Delete'}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={openNewNote} className="ml-auto gap-1.5 rounded-full">
                      <PenLine className="h-3.5 w-3.5" /> Write a note
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <p className="mt-5 text-[15px] leading-relaxed text-neutral-500">Nothing written for this day yet.</p>
                  <div className="mt-6 border-t border-neutral-200/80 pt-4">
                    <Button onClick={openNewNote} className="rounded-full">
                      <PenLine className="mr-2 h-4 w-4" /> Write a note
                    </Button>
                  </div>
                </>
              )}

              {journalView === 'page' && selectedNotes.length > 1 && (
                <div className="mt-5 flex items-center justify-between">
                  <button
                    type="button"
                    onClick={goToPrevPage}
                    disabled={pageIndex === 0}
                    aria-label="Previous page"
                    className="flex h-9 w-9 items-center justify-center rounded-full text-neutral-500 transition hover:bg-white hover:text-neutral-900 disabled:opacity-30 disabled:hover:bg-transparent"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span className="text-xs text-neutral-400">
                    Page {pageIndex + 1} of {selectedNotes.length}
                  </span>
                  <button
                    type="button"
                    onClick={goToNextPage}
                    disabled={pageIndex >= selectedNotes.length - 1}
                    aria-label="Next page"
                    className="flex h-9 w-9 items-center justify-center rounded-full text-neutral-500 transition hover:bg-white hover:text-neutral-900 disabled:opacity-30 disabled:hover:bg-transparent"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
