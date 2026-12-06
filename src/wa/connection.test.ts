import { describe, expect, it, vi } from "vitest";
import {
  createConnection,
  type SocketFactory,
  type SocketLike,
  type WaHandlers,
} from "./connection.js";

type Listener = (arg: unknown) => void;

function fakeSocket() {
  const listeners = new Map<string, Listener[]>();
  const socket = {
    ev: {
      on<T>(event: string, listener: (arg: T) => void) {
        listeners.set(event, [...(listeners.get(event) ?? []), listener as Listener]);
      },
    },
    connect: vi.fn<SocketLike["connect"]>(async () => {}),
    destroy: vi.fn<SocketLike["destroy"]>(async () => {}),
    groupFetchAllParticipating: vi.fn<SocketLike["groupFetchAllParticipating"]>(async () => ({
      "1@g.us": { id: "1@g.us", subject: "Class 3B" },
      "2@g.us": { id: "2@g.us", subject: "Football" },
    })),
    readMessages: vi.fn<SocketLike["readMessages"]>(async () => {}),
    sendPresenceUpdate: vi.fn<SocketLike["sendPresenceUpdate"]>(async () => {}),
  };
  const emit = (event: string, arg: unknown) => {
    for (const l of listeners.get(event) ?? []) l(arg);
  };
  return { socket, emit };
}

function handlers() {
  return {
    onQr: vi.fn<WaHandlers["onQr"]>(),
    onStatus: vi.fn<WaHandlers["onStatus"]>(),
    onMessages: vi.fn<WaHandlers["onMessages"]>(),
  };
}

async function setup() {
  const { socket, emit } = fakeSocket();
  const h = handlers();
  const factory = vi.fn<SocketFactory>(async () => socket);
  const conn = createConnection(factory, "/tmp/auth", h);
  await conn.start();
  return { socket, emit, h, conn, factory };
}

describe("WhatsApp connection", () => {
  it("creates the socket with the auth directory and connects", async () => {
    const { socket, factory } = await setup();
    expect(factory).toHaveBeenCalledWith("/tmp/auth");
    expect(socket.connect).toHaveBeenCalledOnce();
  });

  it("forwards QR codes for pairing", async () => {
    const { emit, h } = await setup();
    emit("connection.update", { qr: "QRDATA" });
    expect(h.onQr).toHaveBeenCalledWith("QRDATA");
    expect(h.onStatus).toHaveBeenCalledWith("qr");
  });

  it("goes invisible (presence unavailable) as soon as it is connected", async () => {
    const { emit, h, socket } = await setup();
    emit("connection.update", { connection: "open" });
    await vi.waitFor(() => expect(h.onStatus).toHaveBeenCalledWith("open"));
    expect(socket.sendPresenceUpdate).toHaveBeenCalledWith("unavailable");
  });

  it("reports connecting and ordinary disconnects", async () => {
    const { emit, h } = await setup();
    emit("connection.update", { connection: "connecting" });
    emit("connection.update", {
      connection: "close",
      lastDisconnect: { error: { output: { statusCode: 428 } } },
    });
    expect(h.onStatus).toHaveBeenNthCalledWith(1, "connecting");
    expect(h.onStatus).toHaveBeenNthCalledWith(2, "closed");
  });

  it("reports a logged-out session so the user can re-link", async () => {
    const { emit, h } = await setup();
    emit("connection.update", {
      connection: "close",
      lastDisconnect: { error: { output: { statusCode: 401 } } },
    });
    expect(h.onStatus).toHaveBeenCalledWith("logged_out");
  });

  it("forwards live messages and history separately", async () => {
    const { emit, h } = await setup();
    const live = [{ key: { remoteJid: "1@g.us", id: "A" } }];
    const history = [{ key: { remoteJid: "1@g.us", id: "B" } }];
    emit("messages.upsert", { messages: live, type: "notify" });
    emit("messages.upsert", { messages: live, type: "append" });
    emit("messaging-history.set", { messages: history });
    expect(h.onMessages).toHaveBeenNthCalledWith(1, live, "live");
    expect(h.onMessages).toHaveBeenNthCalledWith(2, live, "live");
    expect(h.onMessages).toHaveBeenNthCalledWith(3, history, "history");
  });

  it("lists groups as id and name", async () => {
    const { conn } = await setup();
    expect(await conn.listGroups()).toEqual([
      { jid: "1@g.us", name: "Class 3B" },
      { jid: "2@g.us", name: "Football" },
    ]);
  });

  it("marks messages read in batches of at most 100", async () => {
    const { conn, socket } = await setup();
    const keys = Array.from({ length: 150 }, (_, i) => ({
      groupJid: "1@g.us",
      id: `M${i}`,
      senderJid: "x@lid",
    }));
    await conn.markRead(keys);
    expect(socket.readMessages).toHaveBeenCalledTimes(2);
    expect(socket.readMessages.mock.calls[0]?.[0]).toHaveLength(100);
    expect(socket.readMessages.mock.calls[0]?.[0]?.[0]).toEqual({
      remoteJid: "1@g.us",
      id: "M0",
      participant: "x@lid",
      fromMe: false,
    });
  });

  it("does nothing when there is nothing to mark read", async () => {
    const { conn, socket } = await setup();
    await conn.markRead([]);
    expect(socket.readMessages).not.toHaveBeenCalled();
  });

  it("refuses to use the socket before start and closes it on stop", async () => {
    const { socket } = fakeSocket();
    const conn = createConnection(async () => socket, "/tmp/auth", handlers());
    await expect(conn.listGroups()).rejects.toThrow(/not started/);
    await conn.start();
    await conn.stop();
    expect(socket.destroy).toHaveBeenCalledOnce();
  });
});
