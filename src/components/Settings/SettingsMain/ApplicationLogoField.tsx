import ApplicationLogo from '@app/components/Common/ApplicationLogo';
import Button from '@app/components/Common/Button';
import defineMessages from '@app/utils/defineMessages';
import type { ApplicationLogoVariant } from '@server/constants/applicationLogo';
import { APPLICATION_LOGOS } from '@server/constants/applicationLogo';
import { useEffect, useRef, useState } from 'react';
import { useIntl } from 'react-intl';

export const applicationLogoMessages = defineMessages(
  'components.Settings.ApplicationLogo',
  {
    label: 'Full Logo',
    help: 'Shown in the desktop and mobile sidebars. Recommended aspect ratio: 3.35:1 (644 × 192 px). PNG up to 2 MB and 4096 pixels per side.',
    preview: 'Full logo preview',
    stackedLabel: 'Stacked Logo',
    stackedHelp:
      'Shown on sign-in, setup, and password reset screens. Recommended aspect ratio: 1.16:1 (396 × 340 px). PNG up to 2 MB and 4096 pixels per side.',
    stackedPreview: 'Stacked logo preview',
    pending: 'Click Save Changes to apply the logo change.',
    upload: 'Upload',
    remove: 'Remove',
    invalid: 'Choose a valid PNG within the size and dimensions limits.',
    error: 'Could not update the application logo.',
  }
);

const fieldMessages = {
  full: {
    label: applicationLogoMessages.label,
    help: applicationLogoMessages.help,
    preview: applicationLogoMessages.preview,
  },
  stacked: {
    label: applicationLogoMessages.stackedLabel,
    help: applicationLogoMessages.stackedHelp,
    preview: applicationLogoMessages.stackedPreview,
  },
};

export default function ApplicationLogoField({
  variant,
  currentLogo,
  draft,
  disabled,
  invalid,
  onChange,
}: {
  variant: ApplicationLogoVariant;
  currentLogo: string;
  draft: File | null | undefined;
  disabled: boolean;
  invalid: boolean;
  onChange: (draft: File | null | undefined) => void;
}) {
  const intl = useIntl();
  const id = APPLICATION_LOGOS[variant].setting;
  const messages = fieldMessages[variant];
  const input = useRef<HTMLInputElement>(null);
  const [previewUrl, setPreviewUrl] = useState('');

  useEffect(() => {
    if (!draft || invalid) return;

    const url = URL.createObjectURL(draft);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [draft, invalid]);

  const preview =
    draft === null ? '' : draft && !invalid ? previewUrl : currentLogo;

  return (
    <div className="form-row">
      <div className="group-label sm:mt-2">
        <span id={`${id}Label`}>{intl.formatMessage(messages.label)}</span>
        <span id={`${id}Help`} className="label-tip">
          {intl.formatMessage(messages.help)}
        </span>
      </div>
      <div className="form-input-area space-y-2">
        <div
          className={
            variant === 'stacked'
              ? 'relative h-32 w-full max-w-56'
              : 'relative h-24 w-full max-w-56'
          }
        >
          <ApplicationLogo
            src={preview}
            variant={variant}
            alt={intl.formatMessage(messages.preview)}
          />
        </div>
        <input
          ref={input}
          type="file"
          id={id}
          accept="image/png,.png"
          hidden
          disabled={disabled}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) onChange(file);
          }}
        />
        {draft !== undefined && !invalid && (
          <p className="label-tip">
            {intl.formatMessage(applicationLogoMessages.pending)}
          </p>
        )}
        {invalid && (
          <p id={`${id}Error`} role="alert" className="error">
            {intl.formatMessage(applicationLogoMessages.invalid)}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            buttonType="primary"
            buttonSize="sm"
            aria-describedby={`${id}Label ${id}Help`}
            disabled={disabled}
            onClick={() => input.current?.click()}
          >
            {intl.formatMessage(applicationLogoMessages.upload)}
          </Button>
          {(draft || (currentLogo && draft !== null)) && (
            <Button
              type="button"
              buttonSize="sm"
              disabled={disabled}
              aria-describedby={`${id}Label`}
              onClick={() => onChange(currentLogo ? null : undefined)}
            >
              {intl.formatMessage(applicationLogoMessages.remove)}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
