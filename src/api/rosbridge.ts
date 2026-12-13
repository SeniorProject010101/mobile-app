// Minimal rosbridge client (rosbridge v2 protocol: JSON over a WebSocket).
// Uses the WebSocket built into React Native and browsers, so no extra
// libraries are needed in Expo Go.
//
// Protocol reference: https://github.com/RobotWebTools/rosbridge_suite/blob/ros2/ROSBRIDGE_PROTOCOL.md
//
// - Reconnects by itself after the connection drops.
// - A connection attempt that hangs (no answer from the address) is given up
//   after a few seconds and retried.
// - reconnect() throws away a connection that looks open but has gone silent
//   (e.g. Wi-Fi dropped without the socket noticing) and starts a fresh one.
// - Topics passed to advertise() are re-advertised after every reconnect, and
//   topics passed to subscribe() are subscribed to again.
// - Errors that rosbridge reports ({"op": "status", "level": "error"}) go to onError.

import { CONNECT_TIMEOUT_MS, RECONNECT_MS } from './config';

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string };

/** A failed service call also says whether rosbridge itself answered. */
export type ServiceResult<T> = { ok: true; data: T } | { ok: false; error: string; answered: boolean };

export interface RosbridgeEvents {
  onOpen?: () => void;
  /** The connection closed, could not be made, or was dropped by reconnect(). A new attempt is on its way. */
  onClose?: () => void;
  /** rosbridge reported an error, or the address is invalid. */
  onError?: (message: string) => void;
}

const OPEN = 1; // WebSocket.OPEN

export interface SubscribeOptions {
  /** rosbridge sends at most one message per this many ms (0 = every message). */
  throttleRate?: number;
  /** How many messages rosbridge may queue for this client; older ones are dropped. */
  queueLength?: number;
}

interface Subscription {
  type: string;
  handler: (msg: any) => void;
  options: SubscribeOptions;
}

interface PendingCall {
  resolve: (result: ServiceResult<any>) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class RosbridgeClient {
  private socket: WebSocket | null = null;
  private readonly advertised = new Map<string, string>(); // topic -> message type
  private readonly subscriptions = new Map<string, Subscription>(); // topic -> handler
  private readonly pending = new Map<string, PendingCall>();
  private nextId = 1;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;

  constructor(
    readonly url: string,
    private readonly events: RosbridgeEvents = {},
    private readonly reconnectMs = RECONNECT_MS,
    private readonly connectTimeoutMs = CONNECT_TIMEOUT_MS,
  ) {
    this.connect();
  }

  get isOpen(): boolean {
    return this.socket?.readyState === OPEN;
  }

  /** Declares that this client publishes `type` messages on `topic`. */
  advertise(topic: string, type: string) {
    this.advertised.set(topic, type);
    if (this.isOpen) this.send({ op: 'advertise', topic, type });
  }

  /**
   * Receives `type` messages on `topic`: handler is called with each message's
   * content. Stays subscribed across reconnects until unsubscribe(). One handler per topic.
   */
  subscribe(topic: string, type: string, handler: (msg: any) => void, options: SubscribeOptions = {}) {
    this.subscriptions.set(topic, { type, handler, options });
    if (this.isOpen) this.sendSubscribe(topic);
  }

  /** Stops receiving messages on `topic`. */
  unsubscribe(topic: string) {
    if (!this.subscriptions.delete(topic)) return;
    if (this.isOpen) this.send({ op: 'unsubscribe', id: `subscribe:${topic}`, topic });
  }

  /** Publishes a message. Returns false (and sends nothing) while disconnected. */
  publish(topic: string, msg: object): boolean {
    if (!this.isOpen) return false;
    this.send({ op: 'publish', topic, msg });
    return true;
  }

  /** Calls a ROS service through rosbridge. Never throws. */
  callService<T>(service: string, args: object, timeoutMs: number): Promise<ServiceResult<T>> {
    if (!this.isOpen) return Promise.resolve({ ok: false, error: 'not connected', answered: false });
    const id = `call:${service}:${this.nextId++}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, error: 'timed out', answered: false });
      }, timeoutMs);
      this.pending.set(id, { resolve, timer });
      this.send({ op: 'call_service', id, service, args });
    });
  }

  /**
   * Throws away the current connection and connects again straight away.
   * For a connection that still looks open but has stopped answering: nothing
   * more is sent on it, so commands can't pile up behind a dead link.
   */
  reconnect() {
    if (this.closed) return;
    this.dropSocket();
    this.events.onClose?.();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.connect();
  }

  /** Closes the connection for good (no reconnect). Messages already sent are still delivered. */
  close() {
    this.closed = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.dropSocket();
  }

  /** Forgets the current socket (its events are ignored from now on) and closes it. */
  private dropSocket() {
    const socket = this.socket;
    this.socket = null;
    if (this.connectTimer) clearTimeout(this.connectTimer);
    this.connectTimer = null;
    this.failPending('connection closed');
    try {
      socket?.close();
    } catch {
      // Closing a socket that never connected can throw on some platforms; it's gone either way.
    }
  }

  private connect() {
    let socket: WebSocket;
    try {
      socket = new WebSocket(this.url);
    } catch (e) {
      this.events.onError?.(`invalid address ${this.url}: ${e instanceof Error ? e.message : String(e)}`);
      this.events.onClose?.();
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;

    // No answer at all (e.g. the Pi is off the network): give up and try again later.
    this.connectTimer = setTimeout(() => {
      if (this.socket !== socket || socket.readyState === OPEN) return;
      this.dropSocket();
      this.events.onClose?.();
      this.scheduleReconnect();
    }, this.connectTimeoutMs);

    socket.onopen = () => {
      if (this.socket !== socket) return;
      if (this.connectTimer) clearTimeout(this.connectTimer);
      this.connectTimer = null;
      for (const [topic, type] of this.advertised) this.send({ op: 'advertise', topic, type });
      for (const topic of this.subscriptions.keys()) this.sendSubscribe(topic);
      this.events.onOpen?.();
    };
    socket.onmessage = (event) => {
      if (this.socket === socket) this.receive(event.data);
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.dropSocket();
      this.events.onClose?.();
      this.scheduleReconnect();
    };
    // An error is always followed by close, which handles it.
    socket.onerror = () => {};
  }

  private scheduleReconnect() {
    if (this.closed || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closed) this.connect();
    }, this.reconnectMs);
  }

  private sendSubscribe(topic: string) {
    const sub = this.subscriptions.get(topic);
    if (!sub) return;
    const { throttleRate, queueLength } = sub.options;
    this.send({
      op: 'subscribe',
      id: `subscribe:${topic}`,
      topic,
      type: sub.type,
      ...(throttleRate !== undefined && { throttle_rate: throttleRate }),
      ...(queueLength !== undefined && { queue_length: queueLength }),
    });
  }

  private send(message: object) {
    this.socket?.send(JSON.stringify(message));
  }

  private receive(data: unknown) {
    let message: any;
    try {
      message = JSON.parse(String(data));
    } catch {
      return; // not rosbridge JSON; ignore
    }
    if (message?.op === 'publish') {
      this.subscriptions.get(message.topic)?.handler(message.msg);
    } else if (message?.op === 'service_response') {
      const call = this.pending.get(message.id);
      if (!call) return;
      this.pending.delete(message.id);
      clearTimeout(call.timer);
      call.resolve(
        message.result === false
          ? { ok: false, error: typeof message.values === 'string' ? message.values : 'service call failed', answered: true }
          : { ok: true, data: message.values },
      );
    } else if (message?.op === 'status' && message.level === 'error') {
      this.events.onError?.(String(message.msg ?? 'rosbridge error'));
    }
  }

  private failPending(error: string) {
    for (const call of this.pending.values()) {
      clearTimeout(call.timer);
      call.resolve({ ok: false, error, answered: false });
    }
    this.pending.clear();
  }
}
