import { MAX_POINTS } from '@server/constants/points';
import { getRepository } from '@server/datasource';
import { User } from '@server/entity/User';
import type {
  PointsAdjustmentBody,
  PointsAdjustmentResponse,
  PointsBalanceResponse,
  PointsTransactionsResponse,
} from '@server/interfaces/api/pointsInterfaces';
import { Permission } from '@server/lib/permissions';
import pointsService from '@server/lib/points';
import { getSettings } from '@server/lib/settings';
import { isAuthenticated } from '@server/middleware/auth';
import { Router } from 'express';
import { z } from 'zod';

const userPointsRoutes = Router({ mergeParams: true });

const adjustmentSchema = z.object({
  amount: z
    .number()
    .int()
    .min(-MAX_POINTS)
    .max(MAX_POINTS)
    .refine((amount) => amount !== 0),
  description: z.string().max(500).optional(),
});

const paginationSchema = z.object({
  skip: z.coerce.number().int().min(0).default(0),
  take: z.coerce.number().int().min(1).max(100).default(25),
});

userPointsRoutes.use(async (req, _res, next) => {
  const userId = Number(req.params.id);
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    return next({ status: 400, message: 'Invalid user ID.' });
  }
  if (
    req.user?.id !== userId &&
    !req.user?.hasPermission(Permission.MANAGE_REQUESTS)
  ) {
    return next({
      status: 403,
      message: "You do not have permission to view this user's points.",
    });
  }
  if (!(await getRepository(User).existsBy({ id: userId }))) {
    return next({ status: 404, message: 'User not found.' });
  }
  next();
});

userPointsRoutes.get<{ id: string }, PointsBalanceResponse>(
  '/',
  async (req, res) => {
    return res.status(200).json({
      ...getSettings().points,
      balance: await pointsService.getBalance(Number(req.params.id)),
    });
  }
);

userPointsRoutes.get<{ id: string }, PointsTransactionsResponse>(
  '/transactions',
  async (req, res, next) => {
    if (
      req.user?.id !== Number(req.params.id) &&
      !req.user?.hasPermission(Permission.ADMIN)
    ) {
      return next({
        status: 403,
        message:
          "You do not have permission to view this user's points history.",
      });
    }
    const pagination = paginationSchema.safeParse(req.query);
    if (!pagination.success) {
      return next({ status: 400, message: 'Invalid pagination.' });
    }
    return res
      .status(200)
      .json(
        await pointsService.getTransactions(
          Number(req.params.id),
          pagination.data.skip,
          pagination.data.take
        )
      );
  }
);

userPointsRoutes.post<
  { id: string },
  PointsAdjustmentResponse,
  PointsAdjustmentBody
>('/adjust', isAuthenticated(Permission.ADMIN), async (req, res, next) => {
  if (!req.user) return next({ status: 403, message: 'Permission denied.' });
  const adjustment = adjustmentSchema.safeParse(req.body);
  if (!adjustment.success) {
    return next({ status: 400, message: 'Invalid points adjustment.' });
  }
  const userId = Number(req.params.id);
  const transaction = await pointsService.adjust(
    userId,
    adjustment.data.amount,
    req.user.id,
    adjustment.data.description
  );
  return res.status(201).json({
    transaction,
    balance: await pointsService.getBalance(userId),
  });
});

export default userPointsRoutes;
