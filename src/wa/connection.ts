/**
 * Read-only WhatsApp connection (SPEC §2.1, §4.1, §4.3; ADR 0001).
 *
 * The only outgoing actions are presence "unavailable" and read receipts.
 * Do not add any other socket method here: see CLAUDE.md guardrail 1.
 */
import { DisconnectReason } from "baileys";
import type { GroupInfo } from "../core/groups.js";
import type { IncomingMessage } from "../core/messages.js";
import type { PendingReceipt } from "../store/store.js";

/** The subset of the Baileys socket this project is allowed to use. */
export interface SocketLike {
  ev: { on<T>(event: string, listener: (arg: T) => void): void };
  connect(): Promise<void>;
  destroy(): Promise<void>;
  groupFetchAllParticipating(): Promise<Record<string, { id: string; subject: string }>>;
  readMessages(
    keys: { remoteJid: string; id: string; participant: string; fromMe: boolean }[],
  ): Promise<void>;
  sendPresenceUpdate(type: "unavailable"): Promise<void>;
}

export type SocketFactory = (authDir: string) => Promise<SocketLike>;

export type WaStatus = "connecting" | "qr" | "open" | "closed" | "logged_out";

export interface WaHandlers {
  onQr(qr: string): void;
  onStatus(status: WaStatus): void;
  onMessages(messages: IncomingMessage[], source: "live" | "history"): void;
}

export interface WaConnection {
  start(): Promise<void>;
  stop(): Promise<void>;
  listGroups(): Promise<GroupInfo[]>;
  markRead(keys: PendingReceipt[]): Promise<void>;
}

const READ_BATCH = 100;

interface ConnectionUpdate {
  qr?: string;
  connection?: "connecting" | "open" | "close";
  lastDisconnect?: { error?: { output?: { statusCode?: number } } };
}

export function createConnection(
  factory: SocketFactory,
  authDir: string,
  handlers: WaHandlers,
): WaConnection {
  let socket: SocketLike | null = null;

  const requireSocket = (): SocketLike => {
    if (!socket) throw new Error("WhatsApp connection not started");
    return socket;
  };

  return {
    async start() {
      const s = await factory(authDir);
      socket = s;
      s.ev.on("connection.update", (update: ConnectionUpdate) => {
        if (update.qr) {
          handlers.onQr(update.qr);
          handlers.onStatus("qr");
        }
        if (update.connection === "connecting") handlers.onStatus("connecting");
        if (update.connection === "open") {
          void s.sendPresenceUpdate("unavailable").finally(() => handlers.onStatus("open"));
        }
        if (update.connection === "close") {
          const code = update.lastDisconnect?.error?.output?.statusCode;
          handlers.onStatus(code === DisconnectReason.loggedOut ? "logged_out" : "closed");
        }
      });
      s.ev.on("messages.upsert", (event: { messages: IncomingMessage[] }) => {
        handlers.onMessages(event.messages, "live");
      });
      s.ev.on("messaging-history.set", (event: { messages: IncomingMessage[] }) => {
        handlers.onMessages(event.messages, "history");
      });
      await s.connect();
    },
    async stop() {
      await socket?.destroy();
      socket = null;
    },
    async listGroups() {
      const groups = await requireSocket().groupFetchAllParticipating();
      return Object.values(groups).map((g) => ({ jid: g.id, name: g.subject }));
    },
    async markRead(keys) {
      const s = requireSocket();
      for (let i = 0; i < keys.length; i += READ_BATCH) {
        await s.readMessages(
          keys.slice(i, i + READ_BATCH).map((k) => ({
            remoteJid: k.groupJid,
            id: k.id,
            participant: k.senderJid,
            fromMe: false,
          })),
        );
      }
    },
  };
}
