import { Schema, HydratedDocument, Types } from 'mongoose';

export type KudosDocument = HydratedDocument<Kudos>;

/**
 * A public appreciation from a student to a mentor (Programme
 * Slice 5, 2026-11-30). A kudos exists only on top of a REAL
 * mentorship between the two (enforced in kudosService against
 * the Mentorship collection — the mentorshipId is stored here so
 * the "one kudos per mentorship" rule is a lookup, not a guess).
 * `hidden` is the mentor's moderation switch for their own
 * profile: hidden kudos stay stored (the student still sees their
 * own) but never render on the public or in-app profile.
 */
export interface Kudos {
  mentorProfileId: Types.ObjectId;
  studentId: Types.ObjectId;
  mentorshipId: Types.ObjectId;
  text: string;
  hidden: boolean;
}

export const KudosSchema = new Schema<Kudos>({
  mentorProfileId: { type: Schema.Types.ObjectId, ref: 'MentorProfile', required: true, index: true },
  studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  mentorshipId: { type: Schema.Types.ObjectId, ref: 'Mentorship', required: true, index: true },
  text: { required: true, type: String },
  hidden: { default: false, type: Boolean },
}, { timestamps: true });
