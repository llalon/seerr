import { RequestBoostStatus } from '@server/constants/media';
import type { RequestBoostResponse } from '@server/interfaces/api/requestInterfaces';
import useSWR from 'swr';

const useRequestBoosts = (mediaId?: number) =>
  useSWR<RequestBoostResponse[]>(
    mediaId ? `/api/v1/request/boost?mediaId=${mediaId}` : null,
    {
      refreshInterval: (boosts) =>
        boosts?.some(
          ({ status, waitingForItem }) =>
            status === RequestBoostStatus.APPROVED && !waitingForItem
        )
          ? 2000
          : 0,
    }
  );

export default useRequestBoosts;
