/**
 * Adapter from Baileys to `SocketLike`. Exposes only the allowed read-only methods.
 * Not unit-tested: it needs a real WhatsApp connection. Keep it thin.
 */
import { mkdirSync } from "node:fs";
import makeWASocket, { Browsers, useMultiFileAuthState } from "baileys";
import type { IncomingMessage } from "../core/messages.js";
import type { SocketFactory, SocketLike } from "./connection.js";

/** Baileys logs can contain message content, so they are always discarded. */
const silentLogger = {
  level: "silent",
  child: () => silentLogger,
  trace: () => {},
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

export const baileysSocketFactory: SocketFactory = async (authDir) => {
  mkdirSync(authDir, { recursive: true, mode: 0o700 });
  const { state, saveCreds } = await useMultiFileAuthState(authDir);
  const sock = makeWASocket({
    auth: state,
    autoConnect: false,
    browser: Browsers.macOS("Chrome"),
    logger: silentLogger,
    markOnlineOnConnect: false,
    syncFullHistory: false,
  });
  sock.ev.on("creds.update", saveCreds);

  const socket: SocketLike = {
    ev: {
      on(event, listener) {
        const forward = listener as (arg: unknown) => void;
        if (event === "connection.update") sock.ev.on("connection.update", forward);
        else if (event === "messages.upsert") {
          sock.ev.on("messages.upsert", (e) =>
            forward({ messages: e.messages as IncomingMessage[] }),
          );
        } else if (event === "messaging-history.set") {
          sock.ev.on("messaging-history.set", (e) =>
            forward({ messages: e.messages as IncomingMessage[] }),
          );
        } else throw new Error(`Unsupported event: ${event}`);
      },
    },
    connect: () => sock.connect(),
    destroy: () => sock.destroy(),
    groupFetchAllParticipating: () => sock.groupFetchAllParticipating(),
    readMessages: (keys) => sock.readMessages(keys),
    sendPresenceUpdate: (type) => sock.sendPresenceUpdate(type),
  };
  return socket;
};
