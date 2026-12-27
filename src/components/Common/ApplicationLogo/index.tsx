import useSettings from '@app/hooks/useSettings';
import type { ApplicationLogoVariant } from '@server/constants/applicationLogo';
import { APPLICATION_LOGOS } from '@server/constants/applicationLogo';
import Image from 'next/image';
import { useState } from 'react';

export default function ApplicationLogo({
  src,
  alt,
  eager = false,
  variant = 'full',
}: {
  src?: string;
  alt?: string;
  eager?: boolean;
  variant?: ApplicationLogoVariant;
}) {
  const { currentSettings } = useSettings();
  const source = src ?? currentSettings[APPLICATION_LOGOS[variant].setting];
  return (
    <LogoImage
      key={source}
      src={source}
      fallback={`/logo_${variant}.svg`}
      alt={alt ?? (currentSettings.applicationTitle || 'Logo')}
      eager={eager}
    />
  );
}

function LogoImage({
  src,
  fallback,
  alt,
  eager,
}: {
  src: string;
  fallback: string;
  alt: string;
  eager: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const customLogo = src && !failed;

  return (
    <Image
      src={customLogo ? src : fallback}
      alt={alt}
      fill
      unoptimized
      className="object-contain"
      loading={eager ? 'eager' : 'lazy'}
      onError={customLogo ? () => setFailed(true) : undefined}
    />
  );
}
