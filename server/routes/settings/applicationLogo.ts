import {
  APPLICATION_LOGO_FILENAME,
  APPLICATION_LOGO_MAX_BYTES,
} from '@server/constants/applicationLogo';
import { isValidApplicationLogo } from '@server/lib/applicationLogoImage';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import { appDataPath } from '@server/utils/appDataVolume';
import type { RequestHandler } from 'express';
import { Router } from 'express';
import fs from 'fs/promises';
import path from 'path';

const logoDirectory = path.join(appDataPath(), 'branding');
const logoPath = path.join(logoDirectory, APPLICATION_LOGO_FILENAME);
const temporaryLogoPath = `${logoPath}.tmp`;
const routes = Router();
let logoUpdate: Promise<void> = Promise.resolve();

async function removeFile(filePath: string) {
  await fs.rm(filePath, { force: true }).catch((error) => {
    logger.warn('Unable to remove application logo file', {
      label: 'Settings',
      error,
    });
  });
}

function updateLogo(image?: Buffer) {
  const update = logoUpdate.then(async () => {
    const settings = getSettings();
    if (!image) {
      if (settings.main.applicationLogo) {
        await settings.saveApplicationLogo('');
      }
      await fs.rm(logoPath, { force: true });
      return;
    }

    const hasLogo = settings.main.applicationLogo === APPLICATION_LOGO_FILENAME;
    try {
      await fs.mkdir(logoDirectory, { recursive: true });
      await fs.writeFile(temporaryLogoPath, image);
      await fs.rename(temporaryLogoPath, logoPath);
      if (!hasLogo) {
        await settings.saveApplicationLogo(APPLICATION_LOGO_FILENAME);
      }
    } catch (error) {
      await removeFile(temporaryLogoPath);
      if (!hasLogo) await removeFile(logoPath);
      throw error;
    }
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
  if (!image || !isValidApplicationLogo(image)) {
    return next({
      status: 400,
      message: 'Upload a valid PNG within the logo dimensions limit.',
    });
  }

  await updateLogo(image);
  return res.status(204).end();
});

routes.delete('/', async (_req, res) => {
  await updateLogo();
  return res.status(204).end();
});

export const serveApplicationLogo: RequestHandler = (_req, res, next) => {
  if (getSettings().main.applicationLogo !== APPLICATION_LOGO_FILENAME) {
    return next({ status: 404, message: 'Application logo not found.' });
  }

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  return res.sendFile(APPLICATION_LOGO_FILENAME, {
    root: logoDirectory,
    cacheControl: false,
  });
};

export default routes;
