import { Schema, HydratedDocument, Types } from 'mongoose';

export type SessionWrapUpDocument = HydratedDocument<SessionWrapUp>;

export interface SessionWrapUpItem {
  title: string;
  description: string;
}

/**
 * (Programme Slice 7, 2026-11-30) The post-session wrap-up for ONE
 * session. The platform has no transcript and no session notes, so
 * the raw material is what a participant writes after the session:
 * `coveredText` (what was covered) and `actionItemsText` (the
 * action items, as free text). Mentorly AI can then ORGANISE that
 * text into `summary` + `proposedItems` — proposals only, stored
 * as generated with `summaryGeneratedAt`. Proposals become real
 * goals ONLY when the mentorship's STUDENT confirms them (the
 * goals are the student's), choosing one target date for all of
 * them; the created goal ids are recorded in `confirmedGoalIds`
 * with `confirmedAt` / `confirmedBy`. Until that confirmation,
 * nothing is written to the goals collection — and if no wrap-up
 * text exists, no summary can exist either.
 */
export interface SessionWrapUp {
  sessionId: Types.ObjectId;
  mentorshipId: Types.ObjectId;
  coveredText: string;
  actionItemsText: string;
  writtenBy: string; // User ID string representation
  summary?: string;
  proposedItems: SessionWrapUpItem[];
  summaryGeneratedAt?: Date;
  confirmedAt?: Date;
  confirmedBy?: string; // User ID string representation (the student)
  confirmedGoalIds: string[];
}

export const SessionWrapUpSchema = new Schema<SessionWrapUp>({
  sessionId: { type: Schema.Types.ObjectId, ref: 'Session', required: true, index: true },
  mentorshipId: { type: Schema.Types.ObjectId, ref: 'Mentorship', required: true, index: true },
  coveredText: { required: true, type: String },
  actionItemsText: { required: true, type: String },
  writtenBy: { required: true, type: String },
  summary: { type: String },
  proposedItems: {
    type: [
      new Schema<SessionWrapUpItem>({
        title: { required: true, type: String },
        description: { required: true, type: String },
      }, { _id: false }),
    ],
    default: [],
  },
  summaryGeneratedAt: { type: Date },
  confirmedAt: { type: Date },
  confirmedBy: { type: String },
  confirmedGoalIds: { type: [String], default: [] },
}, { timestamps: true });

// One wrap-up per session — either participant edits the same one.
SessionWrapUpSchema.index({ sessionId: 1 }, { unique: true });
