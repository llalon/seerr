import type { PointsSettings } from '@server/lib/points/config';
import type { AllSettings } from '@server/lib/settings';

const removePointsToggle = (settings: AllSettings): AllSettings => {
  // Older fork configurations may still contain the retired feature flag.
  const points = settings.main?.points as
    | (PointsSettings & { enabled?: boolean })
    | undefined;
  if (points) {
    delete points.enabled;
  }
  return settings;
};

export default removePointsToggle;
