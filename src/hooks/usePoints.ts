import { Permission, useUser } from '@app/hooks/useUser';
import type { PointsBalanceResponse } from '@server/interfaces/api/pointsInterfaces';
import useSWR, { mutate } from 'swr';

export function usePoints(userId?: number) {
  const { user, hasPermission } = useUser();
  const own = !userId || userId === user?.id;
  const self = useSWR<PointsBalanceResponse>(
    user ? `/api/v1/user/${user.id}/points` : null,
    { refreshInterval: 30000 }
  );
  const other = useSWR<PointsBalanceResponse>(
    user &&
      !own &&
      hasPermission([Permission.ADMIN, Permission.MANAGE_REQUESTS], {
        type: 'or',
      })
      ? `/api/v1/user/${userId}/points`
      : null
  );
  return {
    settings: self.data,
    balance: own ? self.data?.balance : other.data?.balance,
  };
}

export function revalidatePoints() {
  void mutate(
    (key) =>
      typeof key === 'string' &&
      /^\/api\/v1\/user\/\d+\/points(?:[/?]|$)/.test(key)
  );
}
