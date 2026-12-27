import useSettings from '@app/hooks/useSettings';
import useToasts from '@app/hooks/useToasts';
import type { ApplicationLogoVariant } from '@server/constants/applicationLogo';
import {
  APPLICATION_LOGOS,
  APPLICATION_LOGO_MAX_BYTES,
  APPLICATION_LOGO_SETTINGS_PATH,
  APPLICATION_LOGO_VARIANTS,
} from '@server/constants/applicationLogo';
import type { PublicSettingsResponse } from '@server/interfaces/api/settingsInterfaces';
import axios from 'axios';
import { useState } from 'react';
import { useIntl } from 'react-intl';
import { mutate } from 'swr';
import { applicationLogoMessages } from './ApplicationLogoField';

type LogoDraft = { file: File | null; invalid: boolean };
type LogoSetting =
  (typeof APPLICATION_LOGOS)[ApplicationLogoVariant]['setting'];
const publicSettingsUrl = '/api/v1/settings/public';

export default function useApplicationLogoDrafts() {
  const { currentSettings } = useSettings();
  const { addToast } = useToasts();
  const intl = useIntl();
  const [drafts, setDrafts] = useState<
    Partial<Record<ApplicationLogoVariant, LogoDraft>>
  >({});

  function changeDraft(
    variant: ApplicationLogoVariant,
    file: File | null | undefined
  ) {
    const invalid =
      !!file && (file.size === 0 || file.size > APPLICATION_LOGO_MAX_BYTES);
    setDrafts((previous) => ({
      ...previous,
      [variant]: file === undefined ? undefined : { file, invalid },
    }));
  }

  async function saveDrafts(canEdit: boolean) {
    const changed: Partial<Record<LogoSetting, string>> = {};
    let saved = true;
    for (const variant of APPLICATION_LOGO_VARIANTS) {
      const draft = drafts[variant];
      if (!canEdit || !draft) continue;

      const { routeSuffix, setting } = APPLICATION_LOGOS[variant];
      const endpoint = `/api/v1/settings${APPLICATION_LOGO_SETTINGS_PATH}${routeSuffix}`;
      try {
        if (draft.file) {
          const body = new FormData();
          body.append('logo', draft.file);
          await axios.post(endpoint, body);
        } else {
          await axios.delete(endpoint);
        }
        changed[setting] = '';
        changeDraft(variant, undefined);
      } catch (error) {
        const status = axios.isAxiosError(error)
          ? error.response?.status
          : undefined;
        setDrafts((previous) => ({
          ...previous,
          [variant]: { ...draft, invalid: status === 400 || status === 413 },
        }));
        addToast(intl.formatMessage(applicationLogoMessages.error), {
          appearance: 'error',
          autoDismiss: true,
        });
        saved = false;
        break;
      }
    }

    if (Object.keys(changed).length) {
      // Remount changed images before fetching their stable URLs again.
      await mutate<PublicSettingsResponse>(
        publicSettingsUrl,
        (settings) => ({ ...(settings ?? currentSettings), ...changed }),
        { revalidate: false }
      );
    }
    await mutate(publicSettingsUrl);
    return saved;
  }

  return {
    drafts,
    changeDraft,
    saveDrafts,
    hasInvalidDraft: Object.values(drafts).some((draft) => draft?.invalid),
  };
}
