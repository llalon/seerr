export const APPLICATION_LOGO_VARIANTS = ['full', 'stacked'] as const;
export type ApplicationLogoVariant = (typeof APPLICATION_LOGO_VARIANTS)[number];

export const APPLICATION_LOGOS = {
  full: {
    filename: 'logo_full.png',
    setting: 'applicationLogo',
    routeSuffix: '',
  },
  stacked: {
    filename: 'logo_stacked.png',
    setting: 'applicationLogoStacked',
    routeSuffix: '/stacked',
  },
} as const;
export type ApplicationLogoFilename =
  (typeof APPLICATION_LOGOS)[ApplicationLogoVariant]['filename'];
export const APPLICATION_LOGO_SETTINGS_PATH = '/application-logo';
export const APPLICATION_LOGO_MAX_BYTES = 2 * 1024 * 1024;
export const APPLICATION_LOGO_MAX_DIMENSION = 4096;
