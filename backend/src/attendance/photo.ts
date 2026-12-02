import sharp = require('sharp');

export const photoLimit = 5 * 1024 * 1024;

export class InvalidPhotoError extends Error {}

export async function normalizePhoto(photo: Buffer) {
  try {
    const image = sharp(photo, { limitInputPixels: 20_000_000 });
    const { format } = await image.metadata();
    if (format !== 'jpeg' && format !== 'png') throw new InvalidPhotoError();
    return await image.rotate().resize(1440, 1440, { fit: 'inside', withoutEnlargement: true }).jpeg().toBuffer();
  } catch {
    throw new InvalidPhotoError('Gunakan foto JPEG/PNG yang valid.');
  }
}
