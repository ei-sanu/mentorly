import { Schema, HydratedDocument, Types } from 'mongoose';

export type ProgrammeEnrolmentDocument = HydratedDocument<ProgrammeEnrolment>;

/**
 * The capacity a member joins a programme in (Programme Slice 4,
 * 2026-11-30) — the member's own platform role at join time. Only
 * STUDENT and MENTOR can enrol; officers and admins run
 * programmes, they do not join them.
 */
export enum ProgrammeEnrolmentRole {
  STUDENT = 'STUDENT',
  MENTOR = 'MENTOR',
}

export interface ProgrammeEnrolment {
  programmeId: Types.ObjectId;
  userId: Types.ObjectId;
  role: ProgrammeEnrolmentRole;
}

export const ProgrammeEnrolmentSchema = new Schema<ProgrammeEnrolment>({
  programmeId: { type: Schema.Types.ObjectId, ref: 'Programme', required: true, index: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  role: { required: true, enum: ProgrammeEnrolmentRole, type: String },
}, { timestamps: true });
