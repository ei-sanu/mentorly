import { Server, Socket } from 'socket.io';
import * as jwt from 'jsonwebtoken';
import { Logger } from '../common/logger';
import { globalEventBus } from '../common/event-bus';
import { UserModel } from '../database/models';
import { talkRoomService } from '../talks/talk-room.service';

const logger = new Logger('TalksGateway');
const userModel = UserModel;

/**
 * Live Talks Room gateway (2026-12-01) — namespace '/talks'.
 *
 * A deliberately close sibling of the chat gateway
 * (sockets/chat.socket.ts): the token auth below is the SAME
 * logic (mock_token_* parse exactly as require-auth.ts, real
 * Clerk JWTs verified via JWKS), the same ack discipline for
 * sends, and the same human-error rule (never emit a raw
 * Mongoose/BSON message). What differs is the room model: rooms
 * are per-TALK (`talk:<talkId>`), membership is gated by
 * talkRoomService (host / ADMIN / CONFIRMED RSVP — the Slice-5
 * meeting-link rule), and presence is per-room rather than
 * per-conversation-partner.
 *
 * Presence: `talkPresence` maps talkId -> userId -> { info,
 * sockets }. A user is IN the room while at least one of their
 * sockets is; attendance (recordJoin/recordLeave in the room
 * service) is written only on the not-present -> present and
 * present -> not-present transitions, so two tabs never double-
 * record. The roster broadcast carries names + roles only.
 *
 * Protocol —
 * client -> server:
 *   join_talk_room { talkId }            (ack { ok, roster } | { ok: false, error })
 *   leave_talk_room { talkId }
 *   send_talk_message { talkId, content } (ack { ok, message } | { ok: false, error })
 * server -> client:
 *   talk_room_joined { talkId, roster }
 *   talk_presence { talkId, roster }
 *   talk_new_message <stored message>     (user + Mentorly AI rows)
 *   talk_room_state { talkId, roomStatus }
 *   talk_error { talkId?, message }
 */

type Ack = (res: { ok: boolean; [key: string]: any }) => void;

interface RoomMember {
  name: string;
  role: string;
  isHost: boolean;
  sockets: Set<string>;
}

const talkPresence = new Map<string, Map<string, RoomMember>>();

function roomName(talkId: string): string {
  return `talk:${talkId}`;
}

function rosterOf(talkId: string): any[] {
  const members = talkPresence.get(talkId);
  if (!members) return [];
  return [...members.entries()].map(([userId, m]) => ({
    userId,
    name: m.name,
    role: m.role,
    isHost: m.isHost,
  }));
}

function broadcastRoster(server: any, talkId: string): void {
  server.to(roomName(talkId)).emit('talk_presence', {
    talkId,
    roster: rosterOf(talkId),
  });
}

/** Human wording for gateway errors — the chat gateway's rule. */
function humanError(err: any, fallback: string): string {
  const isObjectIdError =
    err?.name === 'CastError' || err?.name === 'BSONError' || err?.kind === 'ObjectId';
  if (isObjectIdError) {
    logger.error(`Talks gateway ObjectId error: ${err?.stack || err}`);
    return 'That talk link looks broken. Please go back and try again.';
  }
  return err?.message || fallback;
}

export function attachTalksSocket(io: Server): void {
  const server = io.of('/talks');

  logger.log('Talks gateway initialised');

  // The host ends the room over REST (talks.routes emits this):
  // tell everyone inside, write their leave attendance, and clear
  // presence — an ended room has nobody "in" it.
  globalEventBus.on('talk_room_ended', (payload: { talkId: string }) => {
    try {
      const talkId = payload?.talkId;
      if (!talkId) return;
      server.to(roomName(talkId)).emit('talk_room_state', {
        talkId,
        roomStatus: 'ENDED',
      });
      const members = talkPresence.get(talkId);
      if (members) {
        for (const userId of members.keys()) {
          void talkRoomService.recordLeave(talkId, userId);
        }
        talkPresence.delete(talkId);
      }
      // Drop every socket from the room so no further sends route.
      server.in(roomName(talkId)).socketsLeave(roomName(talkId));
    } catch (err: any) {
      logger.warn(`Failed to close talk room: ${err?.message || err}`);
    }
  });

  async function handleConnection(client: Socket) {
    try {
      const authHeader = client.handshake.auth?.token || client.handshake.headers?.authorization;
      if (!authHeader) {
        client.disconnect(true);
        return;
      }

      const token = authHeader.replace('Bearer ', '');
      let clerkUserId: string;
      // Set only for mock tokens (the only branch that knows the
      // email); the real-JWT branch resolves by clerk id alone.
      let email: string | undefined;

      if (token.startsWith('mock_token_')) {
        // Parse EXACTLY like require-auth.ts / chat.socket.ts:
        // strip the `_role<ROLE>` suffix first, then the clerk id
        // is `mock_user_<email>`; canned dev identities keep the
        // token itself as the clerk id.
        const rawToken = token.replace('mock_token_', '');
        if (rawToken.includes('_role')) {
          const emailPart = rawToken.split('_role')[0];
          clerkUserId = `mock_user_${emailPart}`;
          email = emailPart;
        } else {
          clerkUserId = rawToken;
        }
      } else {
        // Real Clerk JWT — verify signature via JWKS (as chat).
        const jwksUri = process.env.CLERK_JWKS_URL;
        if (!jwksUri || !jwksUri.startsWith('https')) {
          logger.warn('Real JWT received but CLERK_JWKS_URL not configured for WebSocket auth');
          client.disconnect(true);
          return;
        }

        try {
          const jwksRsa = require('jwks-rsa');
          const jwksClient = jwksRsa({
            jwksUri,
            cache: true,
            rateLimit: true,
            jwksRequestsPerMinute: 10,
          });

          const decodedHeader: any = jwt.decode(token, { complete: true });
          if (!decodedHeader?.header?.kid) {
            client.disconnect(true);
            return;
          }

          const key = await jwksClient.getSigningKey(decodedHeader.header.kid);
          const publicKey = key.getPublicKey();
          const verified: any = jwt.verify(token, publicKey);
          clerkUserId = verified.sub;
        } catch (jwtErr: any) {
          logger.warn(`WebSocket JWT verification failed: ${jwtErr.message}`);
          client.disconnect(true);
          return;
        }
      }

      // Same resolution as require-auth.ts: clerk id OR email.
      const user = await userModel
        .findOne(email ? { $or: [{ clerkUserId }, { email }] } : { clerkUserId })
        .lean();

      if (!user) {
        logger.warn(`Talks WS auth: no user for clerkUserId=${clerkUserId} — disconnecting`);
        client.disconnect(true);
        return;
      }

      client.data.user = {
        ...user,
        id: user._id.toString(),
      };
      client.data.talkIds = new Set<string>();
      logger.log(
        `Talks socket connected: ${user.firstName} ${user.lastName} (ID: ${user._id.toString()})`,
      );
    } catch (err: any) {
      logger.error(`Talks socket connection error: ${err.message}`);
      client.disconnect(true);
    }
  }

  /** Remove one socket from a talk room; handles the leave transition. */
  function removeFromRoom(client: Socket, talkId: string): void {
    const userId = client.data?.user?.id;
    client.leave(roomName(talkId));
    (client.data.talkIds as Set<string> | undefined)?.delete(talkId);
    if (!userId) return;
    const members = talkPresence.get(talkId);
    const member = members?.get(userId);
    if (!members || !member) return;
    member.sockets.delete(client.id);
    if (member.sockets.size === 0) {
      members.delete(userId);
      if (members.size === 0) talkPresence.delete(talkId);
      void talkRoomService.recordLeave(talkId, userId);
      broadcastRoster(server, talkId);
    }
  }

  server.on('connection', async (client: Socket) => {
    // Disconnect first (the chat gateway's rule): a drop mid-auth
    // or mid-room must still clear presence + write the leave.
    client.on('disconnect', () => {
      const talkIds = [...((client.data.talkIds as Set<string> | undefined) || [])];
      for (const talkId of talkIds) removeFromRoom(client, talkId);
    });

    await handleConnection(client);

    client.on(
      'join_talk_room',
      async (data: { talkId: string }, ack?: Ack) => {
        const user = client.data.user;
        if (!user?.id) {
          ack?.({ ok: false, error: 'Not signed in. Please reload and try again.' });
          return;
        }
        const talkId = typeof data?.talkId === 'string' ? data.talkId : '';
        try {
          const { talk, access } = await talkRoomService.assertCanJoinRoom(talkId, {
            id: user.id,
            role: user.role,
          });

          client.join(roomName(talkId));
          (client.data.talkIds as Set<string>).add(talkId);

          let members = talkPresence.get(talkId);
          if (!members) {
            members = new Map();
            talkPresence.set(talkId, members);
          }
          const existing = members.get(user.id);
          const isNewPresence = !existing || existing.sockets.size === 0;
          const fullName =
            [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || 'A member';
          if (existing) {
            existing.sockets.add(client.id);
          } else {
            members.set(user.id, {
              name: fullName,
              role: user.role,
              isHost: access === 'host',
              sockets: new Set([client.id]),
            });
          }
          if (isNewPresence) {
            void talkRoomService.recordJoin(talkId, user.id);
            broadcastRoster(server, talkId);
          }

          const roster = rosterOf(talkId);
          client.emit('talk_room_joined', { talkId, roster });
          ack?.({ ok: true, roster, roomStatus: talk.roomStatus });
        } catch (err: any) {
          const message = humanError(err, 'You can’t join this live room.');
          client.emit('talk_error', { talkId, message });
          ack?.({ ok: false, error: message });
        }
      },
    );

    client.on('leave_talk_room', (data: { talkId: string }) => {
      if (typeof data?.talkId === 'string') removeFromRoom(client, data.talkId);
    });

    client.on(
      'send_talk_message',
      async (data: { talkId: string; content: string }, ack?: Ack) => {
        const user = client.data.user;
        if (!user?.id) {
          ack?.({ ok: false, error: 'Not signed in. Please reload and try again.' });
          return;
        }
        const talkId = typeof data?.talkId === 'string' ? data.talkId : '';
        const member = talkPresence.get(talkId)?.get(user.id);
        if (!member || !member.sockets.has(client.id)) {
          ack?.({ ok: false, error: 'Join the live room first, then send your message.' });
          return;
        }
        try {
          const message = await talkRoomService.postMessage(
            talkId,
            { id: user.id, role: user.role },
            data?.content,
          );
          server.to(roomName(talkId)).emit('talk_new_message', message);
          // Ack AFTER save + broadcast (the chat discipline).
          ack?.({ ok: true, message });
          // Mentorly AI answers mentions as a room participant —
          // fire-and-forget: the send never waits on the engine.
          void talkRoomService.handleAiMention(
            talkId,
            { senderId: user.id, text: message.text },
            (aiMessage) => {
              server.to(roomName(talkId)).emit('talk_new_message', aiMessage);
            },
          );
        } catch (err: any) {
          const message = humanError(err, 'Your message could not be sent.');
          client.emit('talk_error', { talkId, message });
          ack?.({ ok: false, error: message });
        }
      },
    );
  });
}
