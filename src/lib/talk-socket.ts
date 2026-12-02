'use client';

import { io, Socket } from 'socket.io-client';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000/api/v1';
const WS_URL = API_BASE_URL.replace(/\/api\/v1\/?$/, '');

/**
 * Singleton Socket.IO client for the live talks room namespace
 * (/talks, Live Talks Room, 2026-12-01). Modelled directly on
 * src/lib/chat-socket.ts: the same token logic (Clerk session JWT,
 * mock_token_* dev shortcut), the same WS_URL derivation, and the
 * same connection discipline (one socket reused even while
 * connecting, dead server-disconnected sockets dropped so the
 * next connect() builds a fresh one, re-join on reconnect).
 *
 * The room is socket-only BY DESIGN: joining, presence, and
 * sending all happen here against the server-side access gate
 * (host, admin, or a confirmed RSVP). There is deliberately NO
 * REST fallback for sending — a message that cannot go over the
 * socket is reported to the caller as an error, never posted
 * through a second path (the chat module's double-write lesson).
 * History and attendance are REST reads (talksService).
 */

export interface TalkRoomMessage {
  id: string;
  talkId: string;
  senderId?: string;
  senderType: 'USER' | 'AI';
  senderName: string;
  text: string;
  createdAt: string;
}

export interface TalkRoomRosterEntry {
  userId: string;
  name: string;
  role: string;
  isHost: boolean;
}

export type TalkRoomMessageHandler = (message: TalkRoomMessage) => void;
export type TalkRoomRosterHandler = (roster: TalkRoomRosterEntry[]) => void;
export type TalkRoomStateHandler = (state: { talkId: string; roomStatus: string }) => void;

interface JoinAck {
  ok: boolean;
  error?: string;
  roster?: TalkRoomRosterEntry[];
  roomStatus?: string;
}

interface SendAck {
  ok: boolean;
  error?: string;
  message?: TalkRoomMessage;
}

class TalkRoomSocketManager {
  private socket: Socket | null = null;
  private connecting: Promise<Socket | null> | null = null;
  private currentTalkId: string | null = null;
  private messageHandlers = new Set<TalkRoomMessageHandler>();
  private rosterHandlers = new Set<TalkRoomRosterHandler>();
  private stateHandlers = new Set<TalkRoomStateHandler>();

  async getToken(maxMs = 3000): Promise<string | null> {
    if (typeof window === 'undefined') return null;

    // Mock-auth dev shortcut — must match services/api.ts and chat-socket.ts.
    const mockToken = localStorage.getItem('mock_user_token');
    const mockEmail = localStorage.getItem('mock_user_email');
    if (mockToken || mockEmail) {
      const email = mockEmail || 'someshranjanbiswal13678@gmail.com';
      const activeRole = localStorage.getItem('active_role') || 'ADMIN';
      return `mock_token_${email}_role${activeRole}`;
    }

    const poll = async (elapsed = 0): Promise<string | null> => {
      const clerk = (window as any).Clerk;
      if (clerk?.loaded && !clerk.session) return null;
      if (clerk?.session) {
        try {
          const token = await clerk.session.getToken();
          if (token) return token;
        } catch {
          // fall through to retry
        }
      }
      if (elapsed >= maxMs) return null;
      await new Promise((r) => setTimeout(r, 150));
      return poll(elapsed + 150);
    };
    return poll();
  }

  async connect(): Promise<Socket | null> {
    if (typeof window === 'undefined') return null;
    // Reuse the one live socket, even while it is still connecting
    // (same rule as chat-socket: a second socket would double-
    // deliver every room event).
    if (this.socket) return this.socket;
    if (this.connecting) return this.connecting;

    this.connecting = (async () => {
      const token = await this.getToken();
      if (!token) return null;

      const socket = io(`${WS_URL}/talks`, {
        auth: { token },
        transports: ['websocket', 'polling'],
        reconnectionAttempts: 5,
        reconnectionDelay: 2000,
      });

      socket.on('connect_error', () => {
        // Silent — the room card shows its own honest "could not
        // connect" state from the failed join ack path.
      });

      // Reconnect attempts exhausted: drop the dead socket so the
      // next connect() builds a fresh one instead of returning it.
      socket.on('reconnect_failed', () => {
        if (this.socket === socket) this.socket = null;
      });

      // A SERVER-initiated disconnect never auto-reconnects (see
      // chat-socket.ts, 2026-11-20): drop the dead socket so the
      // next connect() builds a fresh one. Transport drops are NOT
      // cleared — socket.io reconnects those itself and the
      // 'connect' handler below re-joins the room.
      socket.on('disconnect', (reason: string) => {
        if (reason === 'io server disconnect' || reason === 'io client disconnect') {
          if (this.socket === socket) this.socket = null;
        }
      });

      // Re-join the current room after a reconnect: the server
      // keeps room membership per connection.
      socket.on('connect', () => {
        if (this.currentTalkId) {
          socket.emit('join_talk_room', { talkId: this.currentTalkId }, () => undefined);
        }
      });

      socket.on('talk_new_message', (message: TalkRoomMessage) => {
        this.messageHandlers.forEach((handler) => handler(message));
      });
      socket.on('talk_presence', (payload: { talkId: string; roster: TalkRoomRosterEntry[] }) => {
        if (payload?.talkId !== this.currentTalkId) return;
        this.rosterHandlers.forEach((handler) => handler(payload.roster || []));
      });
      socket.on('talk_room_state', (payload: { talkId: string; roomStatus: string }) => {
        this.stateHandlers.forEach((handler) => handler(payload));
      });

      this.socket = socket;
      return socket;
    })();

    try {
      return await this.connecting;
    } finally {
      this.connecting = null;
    }
  }

  onMessage(handler: TalkRoomMessageHandler): () => void {
    this.messageHandlers.add(handler);
    return () => this.messageHandlers.delete(handler);
  }

  onRoster(handler: TalkRoomRosterHandler): () => void {
    this.rosterHandlers.add(handler);
    return () => this.rosterHandlers.delete(handler);
  }

  onRoomState(handler: TalkRoomStateHandler): () => void {
    this.stateHandlers.add(handler);
    return () => this.stateHandlers.delete(handler);
  }

  /**
   * Join the room for a talk. Resolves with the server's ack —
   * { ok: false, error } carries the gate's honest refusal (not
   * a confirmed seat, room not open, …) verbatim for the UI.
   */
  async join(talkId: string): Promise<JoinAck> {
    const socket = await this.connect();
    if (!socket) {
      return { ok: false, error: 'Could not connect to the live room. Please try again.' };
    }
    this.currentTalkId = talkId;
    return new Promise<JoinAck>((resolve) => {
      socket.emit('join_talk_room', { talkId }, (ack: JoinAck) => {
        resolve(ack || { ok: false, error: 'The room did not answer. Please try again.' });
      });
    });
  }

  leave(talkId: string): void {
    if (this.socket) {
      this.socket.emit('leave_talk_room', { talkId });
    }
    if (this.currentTalkId === talkId) this.currentTalkId = null;
  }

  /**
   * Send a room message. Ack-based like the chat module: the
   * promise resolves only after the server has SAVED the message
   * and answers with the stored row; the same row also arrives
   * over the broadcast, and the page dedupes by id.
   */
  async send(talkId: string, content: string): Promise<SendAck> {
    const socket = await this.connect();
    if (!socket) {
      return { ok: false, error: 'You are not connected to the live room.' };
    }
    return new Promise<SendAck>((resolve) => {
      socket.emit('send_talk_message', { talkId, content }, (ack: SendAck) => {
        resolve(ack || { ok: false, error: 'The room did not answer. Please try again.' });
      });
    });
  }

  disconnect(): void {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
    this.currentTalkId = null;
  }
}

export const talkRoomSocket = new TalkRoomSocketManager();
