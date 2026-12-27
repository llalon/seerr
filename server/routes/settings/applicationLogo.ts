import { APPLICATION_LOGO_MAX_BYTES } from '@server/constants/applicationLogo';
import { getApplicationLogoFormat } from '@server/lib/applicationLogoImage';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import { appDataPath } from '@server/utils/appDataVolume';
import { randomUUID } from 'crypto';
import type { RequestHandler } from 'express';
import { Router } from 'express';
import fs from 'fs/promises';
import path from 'path';

const logoDirectory = path.join(appDataPath(), 'branding');
const logoFilename = /^[a-f0-9-]{36}\.(png|jpg|webp)$/;
const routes = Router();
let logoUpdate: Promise<void> = Promise.resolve();

async function removeFile(filename: string) {
  if (logoFilename.test(filename)) {
    await fs
      .rm(path.join(logoDirectory, filename), { force: true })
      .catch((error) => {
        logger.warn('Unable to remove application logo file', {
          label: 'Settings',
          error,
        });
      });
  }
}

function updateLogo(upload?: { filename: string; image: Buffer }) {
  const update = logoUpdate.then(async () => {
    const settings = getSettings();
    const previous = settings.main.applicationLogo;
    if (upload) {
      await fs.mkdir(logoDirectory, { recursive: true });
    }

    try {
      if (upload) {
        await fs.writeFile(
          path.join(logoDirectory, upload.filename),
          upload.image,
          { flag: 'wx' }
        );
      }
      await settings.saveApplicationLogo(upload?.filename ?? '');
    } catch (error) {
      if (upload) await removeFile(upload.filename);
      throw error;
    }

    await removeFile(previous);
  });
  logoUpdate = update.catch(() => undefined);
  return update;
}

routes.post('/', async (req, res, next) => {
  const files = (
    req as typeof req & {
      files?: { buffer: Buffer; fieldname: string }[];
    }
  ).files;
  const file = files?.[0];
  const image =
    files?.length === 1 && file?.fieldname === 'logo' ? file.buffer : undefined;
  if (image && image.length > APPLICATION_LOGO_MAX_BYTES) {
    return next({
      status: 413,
      message: 'Application logo exceeds the size limit.',
    });
  }
  const format = image && getApplicationLogoFormat(image);
  if (!image || !format) {
    return next({
      status: 400,
      message:
        'Upload a valid PNG, JPEG, or WebP within the logo dimensions limit.',
    });
  }

  await updateLogo({ filename: `${randomUUID()}.${format}`, image });
  return res.status(204).end();
});

routes.delete('/', async (_req, res) => {
  await updateLogo();
  return res.status(204).end();
});

export const serveApplicationLogo: RequestHandler<{ filename: string }> = (
  req,
  res,
  next
) => {
  const { filename } = req.params;
  if (
    !logoFilename.test(filename) ||
    filename !== getSettings().main.applicationLogo
  ) {
    return next({ status: 404, message: 'Application logo not found.' });
  }

  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.sendFile(filename, {
    root: logoDirectory,
    maxAge: '1d',
    immutable: true,
  });
};

export default routes;
