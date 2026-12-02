// Word-by-word reveal for Mentorly AI replies (2026-12-02, Siri
// spotlight slice — supersedes the 2026-11-21 per-character
// typewriter). Pure helpers — no React, no DOM — so the reveal
// logic is unit-testable in plain node against this exact file.
//
// Both AI surfaces drive these helpers with a timeout chain: the
// chat widget and the Cmd+K spotlight answer sheet. Each tick
// reveals ONE MORE WORD of the already-received reply, at the
// platform's typing speed — an admin-set value in words per
// minute (WPM) that rides on GET /chatbot/status
// (typingSpeedWpm, default 500, admin range 60–1500; see
// backend/src/chatbot/chatbot.service.ts). The interval per word
// is 60000 / WPM ms. Clicking a revealing reply completes it
// instantly, and under prefers-reduced-motion the surfaces show
// the full text at once (they never start the reveal).

/** Fallback when the status read has not landed or fails. Mirrors the backend default. */
export const DEFAULT_TYPING_SPEED_WPM = 500;
/** The admin write range — mirrored here so clients clamp defensively. */
export const MIN_TYPING_SPEED_WPM = 60;
export const MAX_TYPING_SPEED_WPM = 1500;

/**
 * A WPM the reveal can actually use: a finite positive number is
 * rounded and clamped into the admin range; anything else (missing,
 * NaN, non-number) falls back to the default. The setting must
 * never block or break an answer.
 */
export function sanitizeTypingSpeedWpm(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return DEFAULT_TYPING_SPEED_WPM;
  }
  return Math.min(MAX_TYPING_SPEED_WPM, Math.max(MIN_TYPING_SPEED_WPM, Math.round(value)));
}

/** Milliseconds between word reveals at the given speed. */
export function typingIntervalMs(wpm: unknown): number {
  return 60000 / sanitizeTypingSpeedWpm(wpm);
}

/**
 * Advance the reveal by exactly one word: from the current prefix
 * length to just past the next word (including the whitespace that
 * follows it, so the gap appears together with the word). Never
 * past the end of the content. `prev` is a character index into
 * `content`, as produced by this function (or 0).
 */
export function nextTypedLength(prev: number, content: string): number {
  const text = typeof content === 'string' ? content : '';
  const len = text.length;
  if (prev >= len) return len;
  let i = Math.max(0, prev);
  // Whitespace at the cursor belongs to the previous reveal — skip
  // it, then consume the next word, then the whitespace after it.
  while (i < len && /\s/.test(text[i])) i += 1;
  while (i < len && !/\s/.test(text[i])) i += 1;
  while (i < len && /\s/.test(text[i])) i += 1;
  return i;
}

/** What the user sees: the typed prefix while typing, the full text otherwise. */
export function visibleReplyText(
  content: string,
  typedLength: number,
  isTyping: boolean,
): string {
  return isTyping ? content.slice(0, typedLength) : content;
}

/** True only for the one message currently being typed. */
export function isTypingMessage(messageId: number, typingId: number | null): boolean {
  return typingId !== null && messageId === typingId;
}

/** True once every character of the reply is on screen. */
export function isTypingComplete(typedLength: number, fullLength: number): boolean {
  return typedLength >= fullLength;
}
