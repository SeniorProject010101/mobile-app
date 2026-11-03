// A stand-in for global fetch that records every request the app makes
// and lets each test decide how the "robot" answers.

export interface RecordedRequest {
  url: string;
  path: string;
  method: string;
  headers: Record<string, string> | undefined;
  body: any;
}

type Responder = (req: RecordedRequest, init: RequestInit) => Promise<Response> | Response;

export function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  } as Response;
}

const robotOk: Responder = () => jsonResponse({ ok: true, steeringAngle: 0, driving: 'stop' });

export function installFakeFetch(initial: Responder = robotOk) {
  const requests: RecordedRequest[] = [];
  let responder = initial;

  const fetchMock = jest.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const req: RecordedRequest = {
      url,
      path: url.replace(/^https?:\/\/[^/]+/, ''),
      method: init.method ?? 'GET',
      headers: init.headers as Record<string, string> | undefined,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    };
    requests.push(req);
    return responder(req, init);
  });
  global.fetch = fetchMock as unknown as typeof fetch;

  return {
    fetchMock,
    requests,
    /** Change how the fake robot answers from now on. */
    respondWith(next: Responder) {
      responder = next;
    },
    /** Make every request fail as if the robot were unreachable. */
    goOffline() {
      responder = () => Promise.reject(new TypeError('Network request failed'));
    },
    clear() {
      requests.length = 0;
    },
    /** Only the POST /drive commands, in order: e.g. ['forward', 'forward', 'stop']. */
    driveCommands(): string[] {
      return requests.filter((r) => r.path === '/drive').map((r) => r.body.command);
    },
    /** Only the angles sent to POST /steering, in order. */
    steeringAngles(): number[] {
      return requests.filter((r) => r.path === '/steering').map((r) => r.body.angle);
    },
    statusChecks(): RecordedRequest[] {
      return requests.filter((r) => r.path === '/status');
    },
  };
}

export type FakeFetch = ReturnType<typeof installFakeFetch>;
