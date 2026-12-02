import { Schema, HydratedDocument, Types } from 'mongoose';

export type SkillRoadmapDocument = HydratedDocument<SkillRoadmap>;

export interface SkillRoadmapItem {
  itemId: string;
  title: string;
  why: string;
  order: number;
  done: boolean;
  /** Set when the item has been converted into a real goal. */
  goalId?: string;
  /** The mentorship the goal was created under (conversion target). */
  mentorshipId?: string;
}

export interface SkillRoadmapBasis {
  currentSkills: string[];
  targetRole: string;
  targetIndustry: string;
  careerGoals: string[];
}

/**
 * (Programme Slice 7, 2026-11-30) A student's personal skill
 * roadmap: an ordered list of skill milestones Mentorly AI proposes
 * from the student's REAL onboarding/career record (current skills,
 * target role, target industry, career goals — snapshotted in
 * `basedOn` at generation time, so what the roadmap was built from
 * is never a mystery). One roadmap per student profile; generating
 * again REPLACES it wholesale — the old items are gone, there is
 * no fake history. Done/not-done is the student's own state on
 * each item. An item can be converted into a real goal under one
 * of the student's mentorships; the created goal's id is recorded
 * on the item so it converts at most once.
 */
export interface SkillRoadmap {
  studentProfileId: Types.ObjectId;
  studentUserId: string; // User ID string representation
  items: SkillRoadmapItem[];
  basedOn: SkillRoadmapBasis;
  generatedAt: Date;
}

export const SkillRoadmapItemSchema = new Schema<SkillRoadmapItem>({
  itemId: { required: true, type: String },
  title: { required: true, type: String },
  why: { required: true, type: String },
  order: { required: true, type: Number },
  done: { type: Boolean, default: false },
  goalId: { type: String },
  mentorshipId: { type: String },
}, { _id: false });

export const SkillRoadmapSchema = new Schema<SkillRoadmap>({
  studentProfileId: { type: Schema.Types.ObjectId, ref: 'StudentProfile', required: true, index: true },
  studentUserId: { required: true, type: String, index: true },
  items: { type: [SkillRoadmapItemSchema], default: [] },
  basedOn: {
    type: new Schema<SkillRoadmapBasis>({
      currentSkills: { type: [String], default: [] },
      targetRole: { required: true, type: String },
      targetIndustry: { required: true, type: String },
      careerGoals: { type: [String], default: [] },
    }, { _id: false }),
    required: true,
  },
  generatedAt: { required: true, type: Date },
}, { timestamps: true });

// One roadmap per student — regenerating replaces it.
SkillRoadmapSchema.index({ studentProfileId: 1 }, { unique: true });
