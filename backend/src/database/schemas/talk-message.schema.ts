import { Schema, HydratedDocument, Types } from 'mongoose';

export type TalkMessageDocument = HydratedDocument<TalkMessage>;

export enum TalkMessageSenderType {
  USER = 'USER',
  AI = 'AI',
}

/**
 * One message in a talk's live room (Live Talks Room, 2026-12-01).
 * Room messages are PERSISTED — unlike the ephemeral socket
 * traffic around them — so the conversation can be read back on
 * the talk page after the room ends (host, admins and confirmed
 * attendees only; the gate lives in the room service).
 *
 * senderType AI rows are Mentorly AI's own contributions: a live
 * answer to an @-mention, the engine-unavailable notice, and the
 * room open/close system lines the service writes. AI rows carry
 * NO senderId — the AI is not a user and must never be resolvable
 * to one. senderName is a snapshot taken at send time (for AI
 * rows, always "Mentorly AI"), so the history renders exactly
 * what the room showed even if a user later renames themselves.
 */
export interface TalkMessage {
  talkId: Types.ObjectId;
  senderId?: Types.ObjectId;
  senderType: TalkMessageSenderType;
  senderName: string;
  text: string;
}

export const TalkMessageSchema = new Schema<TalkMessage>({
  talkId: { type: Schema.Types.ObjectId, ref: 'Talk', required: true, index: true },
  senderId: { type: Schema.Types.ObjectId, ref: 'User' },
  senderType: {
    required: true,
    default: TalkMessageSenderType.USER,
    enum: TalkMessageSenderType,
    type: String,
  },
  senderName: { required: true, type: String },
  text: { required: true, type: String },
}, { timestamps: true });

TalkMessageSchema.index({ talkId: 1, createdAt: 1 });
