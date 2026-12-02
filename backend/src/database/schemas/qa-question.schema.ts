import { Schema, HydratedDocument, Types } from 'mongoose';
import { Role } from './user.schema';

export type QaQuestionDocument = HydratedDocument<QaQuestion>;

/**
 * One question on the community Q&A board (Programme Slice 6,
 * 2026-11-30). The board is PUBLIC by design inside the platform:
 * every signed-in, non-PENDING member can read every question and
 * answer. The author's role is stored on the row at post time so
 * the board can badge an answer ("Mentor", "Student", …) exactly
 * as it was when written — an alumnus answer stays distinguishable
 * from a peer's even if the account later changes.
 *
 * Only the author's id + role live here. Names are resolved from
 * the User collection at read time, and no contact field (email,
 * phone) is ever copied onto a board row or into a board payload.
 */
export interface QaQuestion {
  authorId: Types.ObjectId;
  authorRole: Role;
  title: string;
  body: string;
  tags: string[];
}

export const QaQuestionSchema = new Schema<QaQuestion>({
  authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  authorRole: { required: true, enum: Role, type: String },
  title: { required: true, trim: true, type: String },
  body: { required: true, trim: true, type: String },
  tags: { type: [String], default: [] },
}, { timestamps: true });
