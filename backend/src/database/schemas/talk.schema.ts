import { Schema, HydratedDocument, Types } from 'mongoose';

export type TalkDocument = HydratedDocument<Talk>;

export enum TalkStatus {
  SCHEDULED = 'SCHEDULED',
  CANCELLED = 'CANCELLED',
}

/**
 * Live-room lifecycle (Live Talks Room, 2026-12-01): a talk's
 * in-platform room is separate state from the talk itself.
 * NOT_OPEN — the host has not opened the room (the default, and
 * the state of every talk created before this feature existed);
 * LIVE — the host (or an admin) opened it and confirmed attendees
 * can join; ENDED — the host closed it, which triggers the
 * Mentorly AI summary of the room's stored conversation. A
 * CANCELLED talk's room can never open (enforced in the room
 * service, not here).
 */
export enum TalkRoomStatus {
  NOT_OPEN = 'NOT_OPEN',
  LIVE = 'LIVE',
  ENDED = 'ENDED',
}

/**
 * The AI summary's honest state, stored on the talk so the page
 * never has to guess: NONE (room not ended yet), PENDING
 * (generation in flight), GENERATED (aiSummary/aiActionItems are
 * real engine output), UNAVAILABLE (the engine could not be
 * reached or returned unusable output — nothing was fabricated;
 * the host can regenerate), NO_CONTENT (the room ended with no
 * attendee/host conversation to summarise).
 */
export enum TalkSummaryStatus {
  NONE = 'NONE',
  PENDING = 'PENDING',
  GENERATED = 'GENERATED',
  UNAVAILABLE = 'UNAVAILABLE',
  NO_CONTENT = 'NO_CONTENT',
}

/**
 * A group session / alumni talk (Programme Slice 5, 2026-11-30):
 * a one-to-many hosted session, deliberately SEPARATE from the
 * 1:1 Session collection — a talk has a host, a seat capacity and
 * an RSVP list, none of which a mentorship session has. The
 * meeting link is a real link the host pastes when creating the
 * talk (validated http/https in the talks service, exactly like
 * session links); no code path in Mentorly generates one.
 */
export interface Talk {
  hostId: Types.ObjectId;
  title: string;
  description?: string;
  startsAt: Date;
  endsAt: Date;
  capacity: number;
  meetingUrl: string;
  status: TalkStatus;
  cancelReason?: string;
  // Live room (2026-12-01) — see TalkRoomStatus / TalkSummaryStatus.
  roomStatus: TalkRoomStatus;
  roomStartedAt?: Date;
  roomEndedAt?: Date;
  aiSummary?: string;
  aiActionItems?: string[];
  summaryStatus: TalkSummaryStatus;
  summaryGeneratedAt?: Date;
}

export const TalkSchema = new Schema<Talk>({
  hostId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  title: { required: true, type: String },
  description: { type: String },
  startsAt: { required: true, type: Date, index: true },
  endsAt: { required: true, type: Date },
  capacity: { required: true, type: Number },
  meetingUrl: { required: true, type: String },
  status: { required: true, default: TalkStatus.SCHEDULED, enum: TalkStatus, index: true, type: String },
  cancelReason: { type: String },
  roomStatus: { required: true, default: TalkRoomStatus.NOT_OPEN, enum: TalkRoomStatus, type: String },
  roomStartedAt: { type: Date },
  roomEndedAt: { type: Date },
  aiSummary: { type: String },
  aiActionItems: { type: [String], default: [] },
  summaryStatus: { required: true, default: TalkSummaryStatus.NONE, enum: TalkSummaryStatus, type: String },
  summaryGeneratedAt: { type: Date },
}, { timestamps: true });
