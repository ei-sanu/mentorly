import { Schema, HydratedDocument, Types } from 'mongoose';

export type ProgrammeDocument = HydratedDocument<Programme>;

export enum ProgrammeStatus {
  UPCOMING = 'UPCOMING',
  ACTIVE = 'ACTIVE',
  CLOSED = 'CLOSED',
}

/**
 * One organiser-managed checkpoint on a programme (Programme
 * Slice 4, 2026-11-30). Milestones are programme-level: a shared
 * checklist every member sees, in due-date order. There is
 * deliberately NO per-student completion state here — that is a
 * later slice, and nothing in this schema pretends otherwise.
 */
export interface ProgrammeMilestone {
  title: string;
  dueDate: Date;
}

export const ProgrammeMilestoneSchema = new Schema<ProgrammeMilestone>({
  title: { required: true, trim: true, type: String },
  dueDate: { required: true, type: Date },
});

export interface Programme {
  title: string;
  description?: string;
  theme?: string;
  startDate: Date;
  endDate: Date;
  status: ProgrammeStatus;
  createdBy: Types.ObjectId;
  milestones: ProgrammeMilestone[];
}

export const ProgrammeSchema = new Schema<Programme>({
  title: { required: true, trim: true, type: String },
  description: { default: '', type: String },
  theme: { default: '', trim: true, type: String },
  startDate: { required: true, type: Date },
  endDate: { required: true, type: Date },
  status: {
    required: true,
    default: ProgrammeStatus.UPCOMING,
    enum: ProgrammeStatus,
    index: true,
    type: String,
  },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  milestones: { type: [ProgrammeMilestoneSchema], default: [] },
}, { timestamps: true });
