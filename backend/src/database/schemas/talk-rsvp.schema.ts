import { Schema, HydratedDocument, Types } from 'mongoose';

export type TalkRsvpDocument = HydratedDocument<TalkRsvp>;

export enum TalkRsvpStatus {
  CONFIRMED = 'CONFIRMED',
  WAITLISTED = 'WAITLISTED',
  CANCELLED = 'CANCELLED',
}

/**
 * One student's RSVP to a talk (Programme Slice 5, 2026-11-30).
 * CONFIRMED = holds a seat; WAITLISTED = queued in createdAt
 * order (the waitlist IS the createdAt ordering of the WAITLISTED
 * rows — there is no separate position field to drift out of
 * sync); CANCELLED = gave the seat up (kept as a row so a
 * re-RSVP is a fresh decision, and so the record of who held a
 * seat survives). One ACTIVE (CONFIRMED or WAITLISTED) RSVP per
 * student per talk — enforced in talksService (the placement /
 * programmes idiom: the guard lives in the service, not a unique
 * index).
 */
export interface TalkRsvp {
  talkId: Types.ObjectId;
  studentId: Types.ObjectId;
  status: TalkRsvpStatus;
  // Live-room attendance (2026-12-01): written ONLY by the room
  // service from real socket join/leave transitions — the first
  // time the student's socket enters the room, and the last time
  // it leaves. Never estimated, never backfilled: a student who
  // never joined keeps attended=false and no timestamps.
  firstJoinedAt?: Date;
  lastLeftAt?: Date;
  attended: boolean;
}

export const TalkRsvpSchema = new Schema<TalkRsvp>({
  talkId: { type: Schema.Types.ObjectId, ref: 'Talk', required: true, index: true },
  studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  status: { required: true, default: TalkRsvpStatus.CONFIRMED, enum: TalkRsvpStatus, index: true, type: String },
  firstJoinedAt: { type: Date },
  lastLeftAt: { type: Date },
  attended: { type: Boolean, default: false },
}, { timestamps: true });

TalkRsvpSchema.index({ talkId: 1, status: 1, createdAt: 1 });
