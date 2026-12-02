import { Schema, HydratedDocument, Types } from 'mongoose';

export type QaHelpfulVoteDocument = HydratedDocument<QaHelpfulVote>;

/**
 * One member's "helpful" vote on one Q&A answer (Programme
 * Slice 6, 2026-11-30). One row per (answer, user): the toggle in
 * QaService looks the pair up first — a second vote from the same
 * user removes the row instead of adding another — so a count is
 * a plain countDocuments over this collection and can never
 * double-count. As with programme enrolments, there is no unique
 * index; the guard lives in the service, the platform idiom.
 */
export interface QaHelpfulVote {
  answerId: Types.ObjectId;
  userId: Types.ObjectId;
}

export const QaHelpfulVoteSchema = new Schema<QaHelpfulVote>({
  answerId: { type: Schema.Types.ObjectId, ref: 'QaAnswer', required: true, index: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
}, { timestamps: true });
