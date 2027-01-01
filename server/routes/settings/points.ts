import type { PointsSettings } from '@server/lib/points/config';
import { pointsSettingsSchema } from '@server/lib/points/config';
import { getSettings } from '@server/lib/settings';
import { Router } from 'express';

const pointsSettingsRoutes = Router();

pointsSettingsRoutes.get<unknown, PointsSettings>('/', (_req, res) =>
  res.json(getSettings().points)
);

pointsSettingsRoutes.post<unknown, PointsSettings, PointsSettings>(
  '/',
  async (req, res, next) => {
    const parsed = pointsSettingsSchema.safeParse(req.body);
    if (!parsed.success)
      return next({ status: 400, message: 'Invalid points settings.' });

    const settings = getSettings();
    settings.points = parsed.data;
    await settings.save();
    return res.json(settings.points);
  }
);

export default pointsSettingsRoutes;
