import {
  createMatch,
  finishMulliganForSeat,
  chooseResource,
  playCard,
  attack,
  moveUnit,
  endTurnForPvP,
  type MatchState,
  type PlayerId,
  type Row,
  type ResourceMode,
} from '../src/game/engine';
import cards from '../src/data/cards.json';

type Seat = {
  displayName: string;
  tokenHash: string;
  deckIds: string[];
  seenRequestIds: string[];
};
type RoomRecord = {
  roomCode: string;
  expiresAt: number;
  seats: [Seat | null, Seat | null];
  match: MatchState | null;
  revision: number;
};
type RoomStatus = 'waiting' | 'playing' | 'finished';
type SocketAttachment = { authenticated: true; seat: PlayerId } | { authenticated: false };
type Socket = WebSocket & {
  serializeAttachment(value: SocketAttachment): void;
  deserializeAttachment(): SocketAttachment | null;
};
type DurableStorage = {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  setAlarm(time: number | Date): Promise<void>;
  deleteAlarm(): Promise<void>;
};
type DurableState = {
  storage: DurableStorage;
  acceptWebSocket(socket: WebSocket): void;
  getWebSockets(): WebSocket[];
};
type DurableNamespace = {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
};
type Env = { ROOMS: DurableNamespace };
type Card = { id: string; rarity: string; type: string; [key: string]: unknown };
const cardById = new Map((cards as Card[]).map((card) => [card.id, card]));
const allowedOrigins = new Set(['https://nyoonsung.github.io', 'http://localhost:5173']);
const codeAlphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const encoder = new TextEncoder();
declare const WebSocketPair: new () => [WebSocket, WebSocket];

function jsonResponse(body: unknown, status = 200, origin?: string): Response {
  const headers = new Headers({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  if (origin && allowedOrigins.has(origin)) {
    headers.set('access-control-allow-origin', origin);
    headers.set('vary', 'Origin');
    headers.set('access-control-allow-methods', 'GET, POST, OPTIONS');
    headers.set('access-control-allow-headers', 'content-type');
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function requestOrigin(request: Request): string | undefined {
  return request.headers.get('origin') ?? undefined;
}
function originAllowed(request: Request): boolean {
  const origin = requestOrigin(request);
  return origin === undefined || allowedOrigins.has(origin);
}
async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = await request.json();
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}
function randomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}
function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
function createCode(): string {
  const bytes = randomBytes(8);
  let code = '';
  for (let i = 0; i < 8; i += 1) code += codeAlphabet[bytes[i] % codeAlphabet.length];
  return code;
}
function randomUint32(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0];
}
async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
function secureEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function validateDeck(value: unknown): value is string[] {
  if (!Array.isArray(value) || value.length !== 30 || value.some((id) => typeof id !== 'string')) return false;
  const counts = new Map<string, number>();
  for (const id of value as string[]) {
    const card = cardById.get(id);
    if (!card || card.rarity === 'token') return false;
    const count = (counts.get(id) ?? 0) + 1;
    if (count > (card.rarity === 'legendary' ? 1 : 2)) return false;
    counts.set(id, count);
  }
  return true;
}
function cleanName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = Array.from(value.trim()).slice(0, 18).join('');
  return name.length ? name : null;
}
function roomStatus(room: RoomRecord): RoomStatus {
  if (!room.match) return 'waiting';
  return room.match.phase === 'over' ? 'finished' : 'playing';
}
function names(room: RoomRecord): [string | null, string | null] {
  return [room.seats[0]?.displayName ?? null, room.seats[1]?.displayName ?? null];
}
function send(socket: WebSocket, value: unknown): void {
  try {
    socket.send(JSON.stringify(value));
  } catch {
    // A stale hibernated socket should not interrupt delivery to other room members.
  }
}
function hiddenProjection(match: MatchState, viewer: PlayerId): MatchState {
  const other: PlayerId = viewer === 0 ? 1 : 0;
  const projected = structuredClone(match) as MatchState;
  projected.players = [structuredClone(match.players[viewer]), structuredClone(match.players[other])];
  projected.active = match.active === viewer ? 0 : 1;
  projected.firstPlayer = match.firstPlayer === viewer ? 0 : 1;
  projected.mulliganFinished = [match.mulliganFinished[viewer], match.mulliganFinished[other]];
  projected.winner = viewer === 0 ? match.winner : match.winner === 'win' ? 'loss' : match.winner === 'loss' ? 'win' : match.winner;
  projected.players[0].deck = projected.players[0].deck.map(() => 'HIDDEN');
  projected.players[1].deck = projected.players[1].deck.map(() => 'HIDDEN');
  projected.players[0].graveyard = projected.players[0].graveyard.map(() => 'HIDDEN');
  projected.players[1].graveyard = projected.players[1].graveyard.map(() => 'HIDDEN');
  projected.players[1].hand = projected.players[1].hand.map((_, index) => ({
    instanceId: `hidden-${index + 1}`,
    cardId: 'HIDDEN',
  }));
  projected.rngState = 0;
  projected.nextInstance = 0;
  projected.globalFlags = {};
  return projected;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = requestOrigin(request);
    if (!originAllowed(request)) return jsonResponse({ error: 'Origin is not allowed.' }, 403);
    if (request.method === 'OPTIONS') {
      if (!origin) return jsonResponse({ error: 'Origin header is required for preflight.' }, 400);
      return new Response(null, { status: 204, headers: {
        'access-control-allow-origin': origin,
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-allow-headers': 'content-type',
        'access-control-max-age': '86400',
        vary: 'Origin',
      } });
    }
    if (url.pathname === '/api/health' && request.method === 'GET') {
      return jsonResponse({ ok: true, service: 'pro-4-friend-server' }, 200, origin);
    }
    if (url.pathname === '/api/friend/rooms' && request.method === 'POST') {
      const body = await readJson(request);
      if (!body) return jsonResponse({ error: 'Expected a JSON object.' }, 400, origin);
      const displayName = cleanName(body.displayName);
      if (!displayName) return jsonResponse({ error: 'displayName must be a non-empty string.' }, 400, origin);
      if (!validateDeck(body.deckIds)) return jsonResponse({ error: 'deckIds must contain exactly 30 known non-token cards, with at most one copy of each legendary and two of every other card.' }, 400, origin);
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const roomCode = createCode();
        const stub = env.ROOMS.get(env.ROOMS.idFromName(roomCode));
        const response = await stub.fetch(new Request('https://friend-room.internal/create', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ roomCode, displayName, deckIds: body.deckIds }),
        }));
        if (response.status === 409) continue;
        return new Response(await response.text(), { status: response.status, headers: {
          'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
          ...(origin ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {}),
        } });
      }
      return jsonResponse({ error: 'Could not allocate a unique room code. Please retry.' }, 503, origin);
    }
    const join = url.pathname.match(/^\/api\/friend\/rooms\/([A-Z0-9]{8})\/join$/);
    if (join && request.method === 'POST') {
      const body = await readJson(request);
      if (!body) return jsonResponse({ error: 'Expected a JSON object.' }, 400, origin);
      const displayName = cleanName(body.displayName);
      if (!displayName) return jsonResponse({ error: 'displayName must be a non-empty string.' }, 400, origin);
      if (!validateDeck(body.deckIds)) return jsonResponse({ error: 'deckIds must contain exactly 30 known non-token cards, with at most one copy of each legendary and two of every other card.' }, 400, origin);
      const stub = env.ROOMS.get(env.ROOMS.idFromName(join[1]));
      const response = await stub.fetch(new Request('https://friend-room.internal/join', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ displayName, deckIds: body.deckIds }),
      }));
      return new Response(await response.text(), { status: response.status, headers: {
        'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
        ...(origin ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {}),
      } });
    }
    const ws = url.pathname.match(/^\/api\/friend\/rooms\/([A-Z0-9]{8})\/ws$/);
    if (ws && request.method === 'GET' && request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
      const stub = env.ROOMS.get(env.ROOMS.idFromName(ws[1]));
      const headers = new Headers(request.headers);
      const response = await stub.fetch(new Request(`https://friend-room.internal/ws`, { method: 'GET', headers }));
      return response;
    }
    return jsonResponse({ error: 'Not found.' }, 404, origin);
  },
};

export class FriendRoom {
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly state: DurableState, _env: Env) {}

  private withQueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation, operation);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }

  private async loadRoom(): Promise<RoomRecord | null> {
    const room = await this.state.storage.get<RoomRecord>('room');
    if (!room || room.expiresAt <= Date.now()) return null;
    return room;
  }

  private async saveRoom(room: RoomRecord): Promise<void> {
    await this.state.storage.put('room', room);
  }

  private sendRoomState(room: RoomRecord, seat: PlayerId, socket: WebSocket): void {
    const playerNames = names(room);
    send(socket, {
      type: 'room.state', seat, players: playerNames,
      status: roomStatus(room), revision: room.revision,
      opponentName: playerNames[seat === 0 ? 1 : 0],
    });
    if (room.match) send(socket, {
      type: 'match.state', revision: room.revision,
      match: hiddenProjection(room.match, seat),
      opponentName: playerNames[seat === 0 ? 1 : 0],
    });
  }

  private broadcast(room: RoomRecord): void {
    for (const socket of this.state.getWebSockets()) {
      const attachment = (socket as Socket).deserializeAttachment();
      if (attachment?.authenticated) this.sendRoomState(room, attachment.seat, socket);
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/create' && request.method === 'POST') {
      return this.withQueue(async () => {
        const body = await readJson(request);
        if (!body) return jsonResponse({ error: 'Expected a JSON object.' }, 400);
        const displayName = cleanName(body.displayName);
        if (!displayName) return jsonResponse({ error: 'displayName must be a non-empty string.' }, 400);
        if (!validateDeck(body.deckIds)) return jsonResponse({ error: 'Invalid deck.' }, 400);
        const previous = await this.state.storage.get<RoomRecord>('room');
        if (previous && previous.expiresAt > Date.now()) return jsonResponse({ error: 'Room code is already in use.' }, 409);
        const token = base64Url(randomBytes(32));
        const room: RoomRecord = {
          roomCode: typeof body.roomCode === 'string' && /^[A-Z0-9]{8}$/.test(body.roomCode) ? body.roomCode : createCode(),
          expiresAt: Date.now() + 24 * 60 * 60 * 1000,
          seats: [{ displayName, tokenHash: await hashToken(token), deckIds: [...body.deckIds as string[]], seenRequestIds: [] }, null],
          match: null, revision: 0,
        };
        await this.saveRoom(room);
        await this.state.storage.setAlarm(room.expiresAt);
        return jsonResponse({ roomCode: room.roomCode, token, seat: 0, expiresAt: room.expiresAt }, 201);
      });
    }
    if (url.pathname === '/join' && request.method === 'POST') {
      return this.withQueue(async () => {
        const body = await readJson(request);
        if (!body) return jsonResponse({ error: 'Expected a JSON object.' }, 400);
        const displayName = cleanName(body.displayName);
        if (!displayName) return jsonResponse({ error: 'displayName must be a non-empty string.' }, 400);
        if (!validateDeck(body.deckIds)) return jsonResponse({ error: 'Invalid deck.' }, 400);
        const room = await this.loadRoom();
        if (!room) return jsonResponse({ error: 'Room does not exist or has expired.' }, 404);
        if (room.seats[1]) return jsonResponse({ error: 'Room is full.' }, 409);
        const token = base64Url(randomBytes(32));
        room.seats[1] = { displayName, tokenHash: await hashToken(token), deckIds: [...body.deckIds as string[]], seenRequestIds: [] };
        room.match = createMatch(room.seats[0]!.deckIds, randomUint32(), room.seats[1].deckIds);
        room.revision += 1;
        await this.saveRoom(room);
        this.broadcast(room);
        return jsonResponse({ roomCode: room.roomCode, token, seat: 1, expiresAt: room.expiresAt }, 201);
      });
    }
    if (url.pathname === '/ws' && request.method === 'GET') {
      if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return jsonResponse({ error: 'WebSocket upgrade required.' }, 426);
      const room = await this.loadRoom();
      if (!room) return jsonResponse({ error: 'Room does not exist or has expired.' }, 404);
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1] as Socket;
      this.state.acceptWebSocket(server);
      server.serializeAttachment({ authenticated: false });
      return new Response(null, { status: 101, webSocket: client } as ResponseInit & { webSocket: WebSocket });
    }
    return jsonResponse({ error: 'Not found.' }, 404);
  }

  async webSocketMessage(webSocket: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const socket = webSocket as Socket;
    await this.withQueue(async () => {
      const attachment = socket.deserializeAttachment();
      let frame: Record<string, unknown>;
      try {
        const text = typeof message === 'string' ? message : new TextDecoder().decode(message);
        const parsed: unknown = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid');
        frame = parsed as Record<string, unknown>;
      } catch {
        send(socket, { type: 'error', reason: 'Invalid JSON frame.' });
        if (!attachment?.authenticated) socket.close(1008, 'auth must be first frame');
        return;
      }
      if (!attachment?.authenticated) {
        if (frame.type !== 'auth' || typeof frame.token !== 'string' || !frame.token) {
          send(socket, { type: 'error', reason: 'First frame must authenticate with {type:"auth",token}.' });
          socket.close(1008, 'authentication required');
          return;
        }
        const room = await this.loadRoom();
        if (!room) { send(socket, { type: 'error', reason: 'Room does not exist or has expired.' }); socket.close(1008, 'room expired'); return; }
        const candidate = await hashToken(frame.token);
        const seatIndex = room.seats.findIndex((seat) => !!seat && secureEqual(seat.tokenHash, candidate));
        if (seatIndex < 0) { send(socket, { type: 'error', reason: 'Invalid seat token.' }); socket.close(1008, 'invalid token'); return; }
        const seat = seatIndex as PlayerId;
        for (const oldSocket of this.state.getWebSockets()) {
          if (oldSocket === socket) continue;
          const oldAttachment = (oldSocket as Socket).deserializeAttachment();
          if (oldAttachment?.authenticated && oldAttachment.seat === seat) oldSocket.close(4001, 'replaced by reconnect');
        }
        socket.serializeAttachment({ authenticated: true, seat });
        this.sendRoomState(room, seat, socket);
        return;
      }
      const room = await this.loadRoom();
      if (!room) { send(socket, { type: 'error', reason: 'Room does not exist or has expired.' }); socket.close(1008, 'room expired'); return; }
      if (frame.type === 'ping') { send(socket, { type: 'pong' }); return; }
      const requestId = typeof frame.requestId === 'string' ? frame.requestId : '';
      if (!requestId || requestId.length > 128) { send(socket, { type: 'action.rejected', requestId: frame.requestId ?? null, reason: 'requestId must be a non-empty string of at most 128 characters.', revision: room.revision }); return; }
      const seat = attachment.seat;
      const seatRecord = room.seats[seat];
      if (!seatRecord) { send(socket, { type: 'error', reason: 'Seat is no longer present.' }); return; }
      if (seatRecord.seenRequestIds.includes(requestId)) { this.sendRoomState(room, seat, socket); return; }
      if (!Number.isSafeInteger(frame.revision) || frame.revision !== room.revision) {
        send(socket, { type: 'action.rejected', requestId, reason: 'Revision conflict; refresh the current match state.', revision: room.revision });
        return;
      }
      if (!room.match) { send(socket, { type: 'action.rejected', requestId, reason: 'The room is waiting for the second player.', revision: room.revision }); return; }
      const actionType = frame.type;
      const isMulligan = actionType === 'mulligan';
      const isSurrender = actionType === 'surrender';
      if (!isMulligan && !isSurrender && room.match.active !== seat) {
        send(socket, { type: 'action.rejected', requestId, reason: 'It is not your active turn.', revision: room.revision });
        return;
      }
      const before = JSON.stringify(room.match);
      let next: MatchState = room.match;
      switch (actionType) {
        case 'mulligan': {
          if (!Array.isArray(frame.selectedIndexes) || frame.selectedIndexes.some((index) => !Number.isInteger(index) || (index as number) < 0)) {
            send(socket, { type: 'action.rejected', requestId, reason: 'selectedIndexes must be an array of non-negative integers.', revision: room.revision }); return;
          }
          next = finishMulliganForSeat(room.match, seat, frame.selectedIndexes as number[]);
          break;
        }
        case 'chooseResource':
          if (!['stable', 'burst', 'bank'].includes(String(frame.mode))) {
            send(socket, { type: 'action.rejected', requestId, reason: 'Invalid resource mode.', revision: room.revision }); return;
          }
          next = chooseResource(room.match, frame.mode as ResourceMode);
          break;
        case 'playCard':
          if (typeof frame.instanceId !== 'string' || (frame.row !== undefined && frame.row !== 'front' && frame.row !== 'back')
            || (frame.slot !== undefined && !Number.isInteger(frame.slot))
            || (frame.targetId !== undefined && typeof frame.targetId !== 'string')) {
            send(socket, { type: 'action.rejected', requestId, reason: 'Invalid playCard arguments.', revision: room.revision }); return;
          }
          next = playCard(room.match, frame.instanceId, frame.row as Row | undefined, frame.slot as number | undefined, frame.targetId as string | undefined);
          break;
        case 'attack':
          if (typeof frame.attackerId !== 'string' || typeof frame.targetId !== 'string') {
            send(socket, { type: 'action.rejected', requestId, reason: 'attackerId and targetId are required.', revision: room.revision }); return;
          }
          next = attack(room.match, frame.attackerId, frame.targetId);
          break;
        case 'move':
          if (typeof frame.instanceId !== 'string' || (frame.row !== 'front' && frame.row !== 'back') || !Number.isInteger(frame.slot)) {
            send(socket, { type: 'action.rejected', requestId, reason: 'Invalid move arguments.', revision: room.revision }); return;
          }
          next = moveUnit(room.match, frame.instanceId, frame.row as Row, frame.slot as number);
          break;
        case 'endTurn':
          next = endTurnForPvP(room.match);
          break;
        case 'surrender': {
          if (room.match.phase === 'over' || room.match.winner !== null) {
            send(socket, { type: 'action.rejected', requestId, reason: 'The match is already over.', revision: room.revision }); return;
          }
          next = structuredClone(room.match);
          next.winner = seat === 0 ? 'loss' : 'win';
          next.phase = 'over';
          next.log = [...next.log, `${room.seats[seat]!.displayName} surrendered.`].slice(-300);
          break;
        }
        default:
          send(socket, { type: 'error', reason: 'Unknown frame type.' });
          return;
      }
      if (JSON.stringify(next) === before) {
        send(socket, { type: 'action.rejected', requestId, reason: 'Action is not legal in the current game state.', revision: room.revision });
        return;
      }
      room.match = next;
      room.revision += 1;
      seatRecord.seenRequestIds.push(requestId);
      await this.saveRoom(room);
      this.broadcast(room);
    });
  }

  async webSocketClose(_webSocket: WebSocket, _code: number, _reason: string, _wasClean: boolean): Promise<void> {
    // Hibernation removes closed sockets automatically; the seat remains reconnectable by token.
  }

  async webSocketError(_webSocket: WebSocket, _error: unknown): Promise<void> {
    // A later reconnect authenticates afresh; no room state is changed by transport errors.
  }

  async alarm(): Promise<void> {
    await this.withQueue(async () => {
      const room = await this.state.storage.get<RoomRecord>('room');
      if (!room || room.expiresAt > Date.now()) return;
      for (const socket of this.state.getWebSockets()) socket.close(1000, 'room expired');
      await this.state.storage.deleteAlarm();
      await this.state.storage.put('room', { ...room, seats: [null, null], match: null, revision: room.revision + 1 });
    });
  }
}
