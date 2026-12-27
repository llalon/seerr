import ApplicationLogo from '@app/components/Common/ApplicationLogo';
import Button from '@app/components/Common/Button';
import useSettings from '@app/hooks/useSettings';
import useToasts from '@app/hooks/useToasts';
import defineMessages from '@app/utils/defineMessages';
import {
  APPLICATION_LOGO_MAX_BYTES,
  APPLICATION_LOGO_MAX_DIMENSION,
} from '@server/constants/applicationLogo';
import axios from 'axios';
import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { useIntl } from 'react-intl';
import { mutate } from 'swr';

const messages = defineMessages('components.Settings.ApplicationLogo', {
  label: 'Application Logo',
  help: 'PNG up to 2 MB and 4096 pixels per side. For a wide logo, try 644 × 192 px.',
  preview: 'Application logo preview',
  upload: 'Upload',
  save: 'Save Logo',
  remove: 'Remove',
  invalid: 'Choose a valid PNG within the size and dimensions limits.',
  uploaded: 'Application logo updated.',
  removed: 'Default application logo restored.',
  error: 'Could not update the application logo.',
});

export default function ApplicationLogoField() {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { currentSettings } = useSettings();
  const input = useRef<HTMLInputElement>(null);
  const [selection, setSelection] = useState<{ file: File; url: string }>();
  const [validatedUrl, setValidatedUrl] = useState<string>();
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const previewUrl = selection?.url;
  const currentLogo = currentSettings.applicationLogo;

  useEffect(() => {
    if (previewUrl) return () => URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  async function updateLogo(file?: File) {
    setBusy(true);
    setInvalid(false);
    try {
      if (file) {
        const body = new FormData();
        body.append('logo', file);
        await axios.post('/api/v1/settings/application-logo', body);
      } else {
        await axios.delete('/api/v1/settings/application-logo');
      }

      await mutate('/api/v1/settings/public');
      setSelection(undefined);
      addToast(
        intl.formatMessage(file ? messages.uploaded : messages.removed),
        {
          appearance: 'success',
          autoDismiss: true,
        }
      );
    } catch (error) {
      const status = axios.isAxiosError(error)
        ? error.response?.status
        : undefined;
      if (status === 400 || status === 413) {
        setInvalid(true);
      } else {
        addToast(intl.formatMessage(messages.error), {
          appearance: 'error',
          autoDismiss: true,
        });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="form-row">
      <div className="group-label sm:mt-2">
        <span id="applicationLogoLabel">
          {intl.formatMessage(messages.label)}
        </span>
        <span id="applicationLogoHelp" className="label-tip">
          {intl.formatMessage(messages.help)}
        </span>
      </div>
      <div className="form-input-area space-y-2">
        <div className="relative h-24 w-full max-w-56">
          {previewUrl && !invalid ? (
            <Image
              key={previewUrl}
              src={previewUrl}
              alt={intl.formatMessage(messages.preview)}
              fill
              unoptimized
              className="object-contain"
              onLoad={({ currentTarget }) => {
                if (
                  currentTarget.naturalWidth > APPLICATION_LOGO_MAX_DIMENSION ||
                  currentTarget.naturalHeight > APPLICATION_LOGO_MAX_DIMENSION
                ) {
                  setInvalid(true);
                } else {
                  setValidatedUrl(previewUrl);
                }
              }}
              onError={() => setInvalid(true)}
            />
          ) : (
            <ApplicationLogo
              src={currentLogo}
              alt={intl.formatMessage(messages.preview)}
            />
          )}
        </div>
        <input
          ref={input}
          type="file"
          id="applicationLogo"
          accept="image/png,.png"
          hidden
          disabled={busy}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (!file) return;
            const isPng =
              file.type === 'image/png' ||
              (!file.type && /\.png$/i.test(file.name));
            const invalidFile =
              !isPng ||
              file.size === 0 ||
              file.size > APPLICATION_LOGO_MAX_BYTES;
            setInvalid(invalidFile);
            setSelection(
              !invalidFile
                ? { file, url: URL.createObjectURL(file) }
                : undefined
            );
          }}
        />
        {selection && <p className="break-all">{selection.file.name}</p>}
        {invalid && (
          <p id="applicationLogoError" role="alert" className="error">
            {intl.formatMessage(messages.invalid)}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            buttonType="primary"
            buttonSize="sm"
            aria-describedby="applicationLogoLabel applicationLogoHelp"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            {intl.formatMessage(messages.upload)}
          </Button>
          {selection && (
            <Button
              type="button"
              buttonSize="sm"
              disabled={busy || invalid || validatedUrl !== selection.url}
              onClick={() => updateLogo(selection.file)}
            >
              {intl.formatMessage(messages.save)}
            </Button>
          )}
          {currentLogo && (
            <Button
              type="button"
              buttonSize="sm"
              disabled={busy}
              onClick={() => updateLogo()}
            >
              {intl.formatMessage(messages.remove)}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
