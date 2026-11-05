// A stand-in for the WebSocket to rosbridge. Records every message the app
// sends and lets each test decide how the "robot" behaves.
// Sockets open (or fail, when offline) on the next timer tick, like a real network.

export interface SentMessage {
  url: string;
  /** Which connection it went out on: 0 = the first socket, 1 = the next... */
  socket: number;
  op: string;
  [key: string]: any;
}

/** One drive message, back in app units: degrees (negative = left) and direction. */
export interface Command {
  angle: number;
  drive: 'forward' | 'backward' | 'stop';
}

export function installFakeBridge() {
  const sockets: FakeSocket[] = [];
  const sent: SentMessage[] = [];
  const bridge = {
    sockets,
    sent,
    /** The car driver node is subscribed to /cmd_vel. */
    driverRunning: true,
    /** When true, service calls are never answered. */
    silent: false,
    /** When true, new connections fail. */
    offline: false,
    /** When true, new connections never open or fail: no answer at all from the address. */
    unreachable: false,
  };

  class FakeSocket {
    static OPEN = 1;
    readyState = 0;
    /** This one connection has gone dead without closing: messages vanish, nothing comes back. */
    silenced = false;
    onopen: ((e: unknown) => void) | null = null;
    onmessage: ((e: { data: string }) => void) | null = null;
    onclose: ((e: unknown) => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;

    constructor(readonly url: string) {
      if (!/^wss?:\/\//.test(url)) throw new SyntaxError(`The URL's scheme must be either 'ws' or 'wss'.`);
      sockets.push(this);
      if (bridge.unreachable) return; // stays "connecting" forever
      setTimeout(() => (bridge.offline ? this.drop() : this.open()), 0);
    }

    send(data: string) {
      if (this.readyState !== 1) throw new Error('send() on a socket that is not open');
      const message = JSON.parse(data);
      sent.push({ url: this.url, socket: sockets.indexOf(this), ...message });
      if (message.op === 'call_service' && !bridge.silent && !this.silenced) {
        setTimeout(() => this.answer(message), 0);
      }
    }

    close() {
      if (this.readyState === 3) return;
      this.readyState = 3;
      setTimeout(() => this.onclose?.({}), 0);
    }

    open() {
      this.readyState = 1;
      this.onopen?.({});
    }

    /** The connection drops (Wi-Fi lost, Pi rebooted...). */
    drop() {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.onerror?.({});
      this.onclose?.({});
    }

    /** rosbridge sends a message to the app. */
    receive(message: object) {
      this.onmessage?.({ data: JSON.stringify(message) });
    }

    private answer(call: { id: string; service: string; args: { topic?: string } }) {
      if (this.readyState !== 1) return;
      if (call.service !== '/rosapi/subscribers') {
        this.receive({ op: 'service_response', id: call.id, service: call.service, values: 'no such service', result: false });
        return;
      }
      const listening = bridge.driverRunning && call.args?.topic === '/cmd_vel';
      this.receive({
        op: 'service_response',
        id: call.id,
        service: call.service,
        values: { subscribers: listening ? ['/car_driver'] : [] },
        result: true,
      });
    }
  }

  global.WebSocket = FakeSocket as unknown as typeof WebSocket;

  const drivePublishes = () => sent.filter((m) => m.op === 'publish' && m.topic === '/cmd_vel');

  return {
    sockets,
    sent,
    get driverRunning() {
      return bridge.driverRunning;
    },
    set driverRunning(v: boolean) {
      bridge.driverRunning = v;
    },
    get silent() {
      return bridge.silent;
    },
    set silent(v: boolean) {
      bridge.silent = v;
    },
    get unreachable() {
      return bridge.unreachable;
    },
    set unreachable(v: boolean) {
      bridge.unreachable = v;
    },
    /** The most recent connection. */
    socket: () => sockets.at(-1)!,
    /** Every drive message, in app units. */
    commands(): Command[] {
      return drivePublishes().map(({ msg }) => {
        const speed: number = msg.twist.linear.x;
        // Yaw rate is flipped when reversing; flip it back to get the wheel direction.
        const wheelRate: number = speed < 0 ? -msg.twist.angular.z : msg.twist.angular.z;
        return {
          angle: Math.round((-wheelRate / 0.3) * 45) || 0, // 0.3 rad/s = full lock (45°)
          drive: speed > 0 ? 'forward' : speed < 0 ? 'backward' : 'stop',
        };
      });
    },
    /** Just the drive direction of each message: e.g. ['forward', 'forward', 'stop']. */
    driveCommands(): string[] {
      return this.commands().map((c) => c.drive);
    },
    /** Just the wheel angle of each message. */
    steeringAngles(): number[] {
      return this.commands().map((c) => c.angle);
    },
    /** Raw TwistStamped messages. */
    driveMessages: () => drivePublishes().map((m) => m.msg),
    /** The driver checks the app made. */
    statusChecks: () => sent.filter((m) => m.op === 'call_service'),
    clear() {
      sent.length = 0;
    },
    /** Drop every connection and refuse new ones. */
    goOffline() {
      bridge.offline = true;
      for (const s of sockets) s.drop();
    },
    goOnline() {
      bridge.offline = false;
    },
  };
}

export type FakeBridge = ReturnType<typeof installFakeBridge>;
