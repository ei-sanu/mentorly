import { Schema, HydratedDocument, Types } from 'mongoose';
import { Role } from './user.schema';

export type QaAnswerDocument = HydratedDocument<QaAnswer>;

/**
 * One answer on the community Q&A board (Programme Slice 6,
 * 2026-11-30). Any signed-in, non-PENDING member may answer —
 * peers included; the author's role is stored on the row so the
 * board (and Mentorly AI's attributed answers) can say who is
 * speaking. `accepted` is the question author's mark: at most one
 * answer per question carries it, enforced in QaService (accepting
 * another answer clears the previous mark in the same operation).
 * Helpful votes are their own collection (qa-helpful-vote), so a
 * count is always a real read, never a cached number on this row.
 */
export interface QaAnswer {
  questionId: Types.ObjectId;
  authorId: Types.ObjectId;
  authorRole: Role;
  body: string;
  accepted: boolean;
}

export const QaAnswerSchema = new Schema<QaAnswer>({
  questionId: { type: Schema.Types.ObjectId, ref: 'QaQuestion', required: true, index: true },
  authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  authorRole: { required: true, enum: Role, type: String },
  body: { required: true, trim: true, type: String },
  accepted: { required: true, default: false, type: Boolean, index: true },
}, { timestamps: true });
