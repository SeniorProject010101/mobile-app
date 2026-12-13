import { MjpegDecoder } from '../../src/api/mjpeg';

const jpeg = Uint8Array.of(255, 216, 1, 255, 0, 2, 255, 217);

it('decodes a frame across every possible split including JPEG markers', () => {
  for (let split = 1; split < jpeg.length; split++) {
    const decoder = new MjpegDecoder();
    expect(decoder.push(jpeg.slice(0, split))).toBeUndefined();
    expect(decoder.push(jpeg.slice(split))).toEqual(jpeg);
  }
});

it('skips multipart headers and older frames and retains a partial next frame', () => {
  const decoder = new MjpegDecoder();
  expect(decoder.push(Uint8Array.of(255, 216, 3, 255, 217, 13, 10, ...jpeg, 255))).toEqual(jpeg);
  expect(decoder.push(jpeg.slice(1))).toEqual(jpeg);
});
