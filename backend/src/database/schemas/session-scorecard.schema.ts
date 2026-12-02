import { Schema, HydratedDocument, Types } from 'mongoose';

export type SessionScorecardDocument = HydratedDocument<SessionScorecard>;

/**
 * (Programme Slice 7, 2026-11-30) A mock-interview scorecard for
 * ONE session. Choice, stated plainly: ANY session in a mentorship
 * can receive one scorecard, and giving a session a scorecard is
 * what designates it as a mock interview — there is no separate
 * flag for a participant to set, so `isMockInterview` is stored
 * true on every scorecard. Only the session's MENTOR scores, once
 * per session (the unique index enforces it), and the mentor can
 * edit their scorecard afterwards. The four rubric categories are
 * integers 1–5, validated by the DTO before they ever reach this
 * schema. The student reads their scorecards; trends are computed
 * from these real rows only.
 */
export interface SessionScorecard {
  sessionId: Types.ObjectId;
  mentorshipId: Types.ObjectId;
  scoredBy: string; // User ID string representation (the mentor)
  isMockInterview: boolean;
  communication: number;
  problemSolving: number;
  technicalDepth: number;
  confidence: number;
  comment?: string;
}

export const SessionScorecardSchema = new Schema<SessionScorecard>({
  sessionId: { type: Schema.Types.ObjectId, ref: 'Session', required: true, index: true },
  mentorshipId: { type: Schema.Types.ObjectId, ref: 'Mentorship', required: true, index: true },
  scoredBy: { required: true, type: String },
  isMockInterview: { type: Boolean, default: true },
  communication: { required: true, type: Number },
  problemSolving: { required: true, type: Number },
  technicalDepth: { required: true, type: Number },
  confidence: { required: true, type: Number },
  comment: { type: String },
}, { timestamps: true });

// One scorecard per session — the mentor edits it in place.
SessionScorecardSchema.index({ sessionId: 1 }, { unique: true });
SessionScorecardSchema.index({ mentorshipId: 1, createdAt: 1 });
