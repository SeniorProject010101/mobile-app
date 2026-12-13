import { fromByteArray } from 'base64-js';

// Network chunks can split JPEG markers or contain several frames. Keep only
// the newest complete picture and cap partial frames on a broken connection.
export class MjpegDecoder {
  private readonly buffer = new Uint8Array(1024 * 1024);
  private size = 0;
  private previous = 0;

  push(chunk: Uint8Array): Uint8Array | undefined {
    let latest: Uint8Array | undefined;
    for (let i = 0; i < chunk.length; i++) {
      const byte = chunk[i];
      if (this.previous === 0xff && byte === 0xd8) {
        this.buffer[0] = 0xff;
        this.size = 1;
      }
      if (this.size) {
        this.buffer[this.size++] = byte;
        if (this.previous === 0xff && byte === 0xd9) {
          latest = this.buffer.slice(0, this.size);
          this.size = 0;
        } else if (this.size === this.buffer.length) {
          this.size = 0;
        }
      }
      this.previous = byte;
    }
    return latest;
  }
}

export async function readMjpeg(
  response: Response,
  signal: AbortSignal,
  onFrame: (uri: string) => void,
) {
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  if (!response.body) throw new Error('Empty camera response');
  const reader = response.body.getReader();
  const decoder = new MjpegDecoder();
  let last = -Infinity;
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) throw new Error('Stream ended');
      const frame = decoder.push(value);
      // Limit base64 conversion so a fast camera leaves time for controls.
      if (frame && Date.now() - last >= 60 && !signal.aborted) {
        last = Date.now();
        onFrame('data:image/jpeg;base64,' + fromByteArray(frame));
      }
    }
  } finally {
    reader.releaseLock();
  }
}
