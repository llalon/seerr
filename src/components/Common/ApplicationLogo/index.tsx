import Image from 'next/image';
import { useState } from 'react';

export default function ApplicationLogo({
  src,
  alt,
  eager = false,
}: {
  src?: string;
  alt: string;
  eager?: boolean;
}) {
  const [failedSource, setFailedSource] = useState<string>();
  const customLogo = src && src !== failedSource ? src : undefined;

  return (
    <Image
      src={customLogo || '/logo_full.svg'}
      alt={alt}
      fill
      unoptimized
      className="object-contain"
      loading={eager ? 'eager' : 'lazy'}
      onError={customLogo ? () => setFailedSource(customLogo) : undefined}
    />
  );
}
