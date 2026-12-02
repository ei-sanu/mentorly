import { Schema, HydratedDocument, Types } from 'mongoose';

export type SessionBriefDocument = HydratedDocument<SessionBrief>;

/**
 * (Programme Slice 7, 2026-11-30) The Mentorly AI session brief for
 * ONE session. A single document holds BOTH audience sections —
 * the mentor-facing brief and the student-facing brief — generated
 * together in one engine call from the mentorship's real records
 * (the student's career profile, the mentor's expertise, the
 * mentorship's goals, its earlier sessions, and its latest feedback
 * text). That is the simpler honest shape: one generation, one
 * stored artefact, either participant reads the section written
 * for them. The text is stored exactly as generated, with the
 * moment it was generated; generating again replaces the document
 * (one brief per session — the unique index below enforces it).
 * Nothing is stored when the AI engine is unavailable.
 */
export interface SessionBrief {
  sessionId: Types.ObjectId;
  mentorshipId: Types.ObjectId;
  mentorBrief: string;
  studentBrief: string;
  generatedBy: string; // User ID string representation, like Session.createdBy
  generatedAt: Date;
}

export const SessionBriefSchema = new Schema<SessionBrief>({
  sessionId: { type: Schema.Types.ObjectId, ref: 'Session', required: true, index: true },
  mentorshipId: { type: Schema.Types.ObjectId, ref: 'Mentorship', required: true, index: true },
  mentorBrief: { required: true, type: String },
  studentBrief: { required: true, type: String },
  generatedBy: { required: true, type: String },
  generatedAt: { required: true, type: Date },
}, { timestamps: true });

// One brief per session — regenerating replaces it.
SessionBriefSchema.index({ sessionId: 1 }, { unique: true });
