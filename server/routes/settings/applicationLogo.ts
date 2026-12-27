import type { ApplicationLogoFilename } from '@server/constants/applicationLogo';
import {
  APPLICATION_LOGOS,
  APPLICATION_LOGO_MAX_BYTES,
} from '@server/constants/applicationLogo';
import { getApplicationLogoPath } from '@server/lib/applicationLogoFiles';
import { isValidApplicationLogo } from '@server/lib/applicationLogoImage';
import logger from '@server/logger';
import { Router } from 'express';
import fs from 'fs/promises';
import path from 'path';

const routes = Router();
let logoUpdate: Promise<void> = Promise.resolve();

function updateLogo(filename: ApplicationLogoFilename, image?: Buffer) {
  const logoPath = getApplicationLogoPath(filename);
  const temporaryLogoPath = `${logoPath}.tmp`;
  const update = logoUpdate.then(async () => {
    if (!image) {
      await fs.rm(temporaryLogoPath, { force: true });
      await fs.rm(logoPath, { force: true });
      return;
    }

    await fs.mkdir(path.dirname(logoPath), { recursive: true });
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

for (const { filename, routeSuffix } of Object.values(APPLICATION_LOGOS)) {
  const endpoint = routeSuffix || '/';
  routes.post(endpoint, async (req, res, next) => {
    const files = (
      req as typeof req & {
        files?: { buffer: Buffer; fieldname: string }[];
      }
    ).files;
    const file = files?.[0];
    const image =
      files?.length === 1 && file?.fieldname === 'logo'
        ? file.buffer
        : undefined;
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

    await updateLogo(filename, image);
    return res.status(204).end();
  });

  routes.delete(endpoint, async (_req, res) => {
    await updateLogo(filename);
    return res.status(204).end();
  });
}

export default routes;
