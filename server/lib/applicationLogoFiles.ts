import type { ApplicationLogoFilename } from '@server/constants/applicationLogo';
import { APPLICATION_LOGOS } from '@server/constants/applicationLogo';
import { stat } from 'node:fs/promises';
import path from 'node:path';

export function getApplicationLogoPath(filename: ApplicationLogoFilename) {
  return path.resolve(
    process.env.CONFIG_DIRECTORY || 'config',
    'branding',
    filename
  );
}

async function getApplicationLogoUrl(filename: ApplicationLogoFilename) {
  const file = await stat(getApplicationLogoPath(filename)).catch(
    () => undefined
  );
  return file?.isFile() ? `/branding/${filename}` : '';
}

export async function getApplicationLogoSettings() {
  const [applicationLogo, applicationLogoStacked] = await Promise.all([
    getApplicationLogoUrl(APPLICATION_LOGOS.full.filename),
    getApplicationLogoUrl(APPLICATION_LOGOS.stacked.filename),
  ]);
  return { applicationLogo, applicationLogoStacked };
}
