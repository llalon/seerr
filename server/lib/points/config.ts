import { z } from 'zod';

export const MAX_POINTS = 2147483647;

export const pointsSettingsSchema = z.object({
  requestCost: z.number().int().min(0).max(MAX_POINTS),
  boostCost: z.number().int().min(0).max(MAX_POINTS),
  superBoostCost: z.number().int().min(0).max(MAX_POINTS),
});

export type PointsSettings = z.infer<typeof pointsSettingsSchema>;

export const defaultPointsSettings: PointsSettings = {
  requestCost: 10,
  boostCost: 5,
  superBoostCost: 15,
};
