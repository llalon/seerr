import { APPLICATION_LOGO_MAX_DIMENSION } from '@server/constants/applicationLogo';

type LogoFormat = 'png' | 'jpg' | 'webp';
type Dimensions = { width: number; height: number };

function pngDimensions(image: Buffer): Dimensions | undefined {
  if (
    image.length < 33 ||
    image.readUInt32BE(8) !== 13 ||
    image.toString('ascii', 12, 16) !== 'IHDR'
  ) {
    return;
  }

  let hasImageData = false;
  for (let offset = 33; offset + 12 <= image.length; ) {
    const size = image.readUInt32BE(offset);
    const type = image.toString('ascii', offset + 4, offset + 8);
    offset += size + 12;
    if (offset > image.length) return;
    if (type === 'IDAT' && size > 0) hasImageData = true;
    if (
      type === 'IEND' &&
      size === 0 &&
      hasImageData &&
      offset === image.length
    ) {
      return { width: image.readUInt32BE(16), height: image.readUInt32BE(20) };
    }
  }
}

function jpegDimensions(image: Buffer): Dimensions | undefined {
  if (image.length < 4 || image.readUInt16BE(image.length - 2) !== 0xffd9)
    return;

  let dimensions: Dimensions | undefined;
  for (let offset = 2; offset < image.length; ) {
    if (image[offset++] !== 0xff) return;
    while (image[offset] === 0xff) offset++;
    const marker = image[offset++];
    if (offset + 2 > image.length) return;
    const size = image.readUInt16BE(offset);
    if (size < 2 || offset + size > image.length - 2) return;

    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      ![0xc4, 0xc8, 0xcc].includes(marker)
    ) {
      if (size < 8) return;
      dimensions = {
        width: image.readUInt16BE(offset + 5),
        height: image.readUInt16BE(offset + 3),
      };
    }
    if (marker === 0xda) return dimensions;
    offset += size;
  }
}

function webpDimensions(image: Buffer): Dimensions | undefined {
  if (image.length < 20 || image.readUInt32LE(4) !== image.length - 8) return;

  let canvas: Dimensions | undefined;
  let dimensions: Dimensions | undefined;
  let hasFrame = false;
  for (let offset = 12; offset < image.length; ) {
    if (offset + 8 > image.length) return;
    const type = image.toString('ascii', offset, offset + 4);
    const size = image.readUInt32LE(offset + 4);
    const start = offset + 8;
    offset = start + size + (size % 2);
    if (offset > image.length) return;

    if (type === 'VP8X' && size === 10) {
      canvas = {
        width: image.readUIntLE(start + 4, 3) + 1,
        height: image.readUIntLE(start + 7, 3) + 1,
      };
    } else if (
      type === 'VP8 ' &&
      size >= 10 &&
      image.readUIntBE(start + 3, 3) === 0x9d012a
    ) {
      dimensions = {
        width: image.readUInt16LE(start + 6) & 0x3fff,
        height: image.readUInt16LE(start + 8) & 0x3fff,
      };
    } else if (type === 'VP8L' && size >= 5 && image[start] === 0x2f) {
      const packed = image.readUInt32LE(start + 1);
      dimensions = {
        width: (packed & 0x3fff) + 1,
        height: ((packed >>> 14) & 0x3fff) + 1,
      };
    } else if (type === 'ANMF' && size > 16) {
      hasFrame = true;
    }
  }

  if (
    canvas &&
    dimensions &&
    (canvas.width !== dimensions.width || canvas.height !== dimensions.height)
  )
    return;
  return dimensions ?? (hasFrame ? canvas : undefined);
}

export function getApplicationLogoFormat(
  image: Buffer
): LogoFormat | undefined {
  let format: LogoFormat;
  let dimensions: Dimensions | undefined;
  if (image.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
    format = 'png';
    dimensions = pngDimensions(image);
  } else if (image[0] === 0xff && image[1] === 0xd8) {
    format = 'jpg';
    dimensions = jpegDimensions(image);
  } else if (
    image.toString('ascii', 0, 4) === 'RIFF' &&
    image.toString('ascii', 8, 12) === 'WEBP'
  ) {
    format = 'webp';
    dimensions = webpDimensions(image);
  } else {
    return;
  }

  if (
    dimensions &&
    dimensions.width > 0 &&
    dimensions.height > 0 &&
    dimensions.width <= APPLICATION_LOGO_MAX_DIMENSION &&
    dimensions.height <= APPLICATION_LOGO_MAX_DIMENSION
  ) {
    return format;
  }
}
