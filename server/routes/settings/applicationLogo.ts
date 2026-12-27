import {
  APPLICATION_LOGO_FILENAME,
  APPLICATION_LOGO_MAX_BYTES,
} from '@server/constants/applicationLogo';
import { isValidApplicationLogo } from '@server/lib/applicationLogoImage';
import logger from '@server/logger';
import { appDataPath } from '@server/utils/appDataVolume';
import type { RequestHandler } from 'express';
import { Router } from 'express';
import fs from 'fs/promises';
import path from 'path';

const logoDirectory = path.join(appDataPath(), 'branding');
const logoPath = path.join(logoDirectory, APPLICATION_LOGO_FILENAME);
const temporaryLogoPath = `${logoPath}.tmp`;
export const APPLICATION_LOGO_ROUTE = `/settings/application-logo/${APPLICATION_LOGO_FILENAME}`;
const routes = Router();
let logoUpdate: Promise<void> = Promise.resolve();

function updateLogo(image?: Buffer) {
  const update = logoUpdate.then(async () => {
    if (!image) {
      await fs.rm(temporaryLogoPath, { force: true });
      await fs.rm(logoPath, { force: true });
      return;
    }

    await fs.mkdir(logoDirectory, { recursive: true });
    try {
      await fs.writeFile(temporaryLogoPath, image);
      await fs.rename(temporaryLogoPath, logoPath);
    } catch (error) {
      await fs.rm(temporaryLogoPath, { force: true }).catch((cleanupError) => {
        logger.warn('Unable to remove temporary application logo', {
          label: 'Settings',
          error: cleanupError,
        });
      });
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

export async function getApplicationLogoUrl() {
  const file = await fs.stat(logoPath).catch(() => undefined);
  return file?.isFile() ? `/api/v1${APPLICATION_LOGO_ROUTE}` : '';
}

export const serveApplicationLogo: RequestHandler = async (_req, res, next) => {
  try {
    const image = await fs.readFile(logoPath);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    return res.type('png').send(image);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'ENOENT' || code === 'EISDIR') {
      return next({ status: 404, message: 'Application logo not found.' });
    }
    throw error;
  }
};

export default routes;
