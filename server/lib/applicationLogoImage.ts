import { APPLICATION_LOGO_MAX_DIMENSION } from '@server/constants/applicationLogo';
import { crc32 } from 'node:zlib';

const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');

export function isValidApplicationLogo(image: Buffer): boolean {
  if (
    image.length < 33 ||
    !image.subarray(0, pngSignature.length).equals(pngSignature) ||
    image.readUInt32BE(8) !== 13 ||
    image.toString('latin1', 12, 16) !== 'IHDR'
  ) {
    return false;
  }

  const width = image.readUInt32BE(16);
  const height = image.readUInt32BE(20);
  if (
    width === 0 ||
    height === 0 ||
    width > APPLICATION_LOGO_MAX_DIMENSION ||
    height > APPLICATION_LOGO_MAX_DIMENSION
  ) {
    return false;
  }

  let hasImageData = false;
  for (let offset = pngSignature.length; offset + 12 <= image.length; ) {
    const size = image.readUInt32BE(offset);
    const checksumOffset = offset + 8 + size;
    if (
      checksumOffset + 4 > image.length ||
      crc32(image.subarray(offset + 4, checksumOffset)) !==
        image.readUInt32BE(checksumOffset)
    ) {
      return false;
    }

    const type = image.toString('latin1', offset + 4, offset + 8);
    offset = checksumOffset + 4;
    if (type === 'IDAT' && size > 0) hasImageData = true;
    if (type === 'IEND') {
      return size === 0 && hasImageData && offset === image.length;
    }
  }
  return false;
}
