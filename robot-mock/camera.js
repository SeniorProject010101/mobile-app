// Simulated camera for the mock robot: draws what a camera on the front of the
// car would see, a road across a checkered field with hills on the horizon,
// from the car's simulated position. Drive forward and the ground moves; steer
// and the hills turn. Frames are PNG files made with Node's built-in zlib, so
// no image libraries are needed.
//
// The real car's camera sends JPEG; the app handles either (it reads the
// message's `format` field).

const zlib = require('zlib');

// ---- PNG encoding ----

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** RGB pixels (width * height * 3 bytes, row by row) -> PNG file bytes. */
function encodePng(width, height, rgb) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bits per channel
  header[9] = 2; // colour type: RGB
  // [10..12] compression, filter, interlace: all 0
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgb.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---- The scene ----

const FOV = (70 * Math.PI) / 180; // horizontal field of view
const CAMERA_HEIGHT = 0.6; // metres above the ground
const SQUARE = 2; // checker size, metres
const ROAD_HALF_WIDTH = 1.6; // the road runs along the x axis, through y = 0
const FOG_DISTANCE = 45; // metres; things fade into the sky colour by here

const SKY_TOP = [104, 160, 222];
const SKY_HORIZON = [214, 230, 245];
const HILLS = [120, 140, 165];
const GRASS = [[96, 150, 80], [80, 132, 66]];
const ROAD = [[92, 94, 100], [86, 88, 94]];
const LINE = [240, 220, 120];

const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Hill height above the horizon (pixels, before scaling) in the direction `azimuth` (radians). */
function hillHeight(azimuth) {
  return 22 + 12 * Math.sin(3 * azimuth + 0.5) + 7 * Math.sin(7 * azimuth + 1.3) + 3 * Math.sin(17 * azimuth + 0.4);
}

/**
 * Renders one frame. pose: { x, y, heading } in metres / radians
 * (heading 0 = along +x, positive = turned left, as in ROS).
 * Returns PNG bytes.
 */
function renderFrame(pose, width = 320, height = 240) {
  const rgb = Buffer.alloc(width * height * 3);
  const f = width / 2 / Math.tan(FOV / 2); // focal length, pixels
  const cx = width / 2;
  const horizon = Math.round(height * 0.4);
  const scale = height / 240;
  const cos = Math.cos(pose.heading);
  const sin = Math.sin(pose.heading);

  // Hill outline for each column.
  const hillTop = new Array(width);
  for (let px = 0; px < width; px++) {
    const azimuth = pose.heading + Math.atan((cx - px) / f);
    hillTop[px] = horizon - Math.round(hillHeight(azimuth) * scale);
  }

  let i = 0;
  for (let py = 0; py < height; py++) {
    if (py < horizon) {
      const sky = mix(SKY_TOP, SKY_HORIZON, py / horizon);
      const hillShade = mix(HILLS, SKY_HORIZON, 0.35 * (1 - (py - horizon * 0.5) / (horizon * 0.5)));
      for (let px = 0; px < width; px++, i += 3) {
        const c = py >= hillTop[px] ? hillShade : sky;
        rgb[i] = c[0];
        rgb[i + 1] = c[1];
        rgb[i + 2] = c[2];
      }
      continue;
    }
    // Ground: how far away this row of pixels is, then where each pixel lands in the world.
    const distance = (CAMERA_HEIGHT * f) / (py - horizon + 0.5);
    // Fog in steps, so the picture compresses well.
    const fog = Math.round(Math.min(1, distance / FOG_DISTANCE) ** 0.8 * 12) / 12;
    for (let px = 0; px < width; px++, i += 3) {
      const lateral = ((cx - px) / f) * distance; // metres to the left of straight ahead
      const wx = pose.x + distance * cos - lateral * sin;
      const wy = pose.y + distance * sin + lateral * cos;
      const checker = (Math.floor(wx / SQUARE) + Math.floor(wy / SQUARE)) & 1;
      let c;
      if (Math.abs(wy) < ROAD_HALF_WIDTH) {
        const dash = Math.abs(wy) < 0.08 && Math.floor(wx / 1.5) % 2 === 0;
        c = dash ? LINE : ROAD[checker];
      } else {
        c = GRASS[checker];
      }
      c = mix(c, SKY_HORIZON, fog);
      rgb[i] = c[0];
      rgb[i + 1] = c[1];
      rgb[i + 2] = c[2];
    }
  }
  return encodePng(width, height, rgb);
}

/**
 * Moves the car for `dt` seconds. A car only turns while it is moving: the yaw
 * rate (rad/s, positive = left) is the one in the last drive message.
 */
function advancePose(pose, speed, yawRate, dt) {
  if (speed === 0 || dt <= 0) return pose;
  const heading = pose.heading + yawRate * dt;
  const mid = (pose.heading + heading) / 2;
  return { x: pose.x + speed * Math.cos(mid) * dt, y: pose.y + speed * Math.sin(mid) * dt, heading };
}

module.exports = { renderFrame, encodePng, advancePose, crc32 };
