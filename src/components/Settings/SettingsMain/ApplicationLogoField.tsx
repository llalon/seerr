import ApplicationLogo from '@app/components/Common/ApplicationLogo';
import Button from '@app/components/Common/Button';
import defineMessages from '@app/utils/defineMessages';
import { useEffect, useRef, useState } from 'react';
import { useIntl } from 'react-intl';

export const applicationLogoMessages = defineMessages(
  'components.Settings.ApplicationLogo',
  {
    label: 'Application Logo',
    help: 'PNG up to 2 MB and 4096 pixels per side. For a wide logo, try 644 × 192 px.',
    preview: 'Application logo preview',
    pending: 'Click Save Changes to apply the logo change.',
    upload: 'Upload',
    remove: 'Remove',
    invalid: 'Choose a valid PNG within the size and dimensions limits.',
    error: 'Could not update the application logo.',
  }
);

export default function ApplicationLogoField({
  currentLogo,
  draft,
  disabled,
  invalid,
  onChange,
}: {
  currentLogo: string;
  draft: File | null | undefined;
  disabled: boolean;
  invalid: boolean;
  onChange: (draft: File | null | undefined) => void;
}) {
  const intl = useIntl();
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
        <span id="applicationLogoLabel">
          {intl.formatMessage(applicationLogoMessages.label)}
        </span>
        <span id="applicationLogoHelp" className="label-tip">
          {intl.formatMessage(applicationLogoMessages.help)}
        </span>
      </div>
      <div className="form-input-area space-y-2">
        <div className="relative h-24 w-full max-w-56">
          <ApplicationLogo
            key={preview}
            src={preview}
            alt={intl.formatMessage(applicationLogoMessages.preview)}
          />
        </div>
        <input
          ref={input}
          type="file"
          id="applicationLogo"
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
          <p id="applicationLogoError" role="alert" className="error">
            {intl.formatMessage(applicationLogoMessages.invalid)}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            buttonType="primary"
            buttonSize="sm"
            aria-describedby="applicationLogoLabel applicationLogoHelp"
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
