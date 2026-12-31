import { boostRefreshInterval } from '@app/utils/refreshIntervalHelper';
import type { RequestBoostResponse } from '@server/interfaces/api/requestInterfaces';
import useSWR from 'swr';

const useRequestBoosts = (mediaId?: number) =>
  useSWR<RequestBoostResponse[]>(
    mediaId ? `/api/v1/request/boost?mediaId=${mediaId}` : null,
    {
      refreshInterval: boostRefreshInterval,
    }
  );

export default useRequestBoosts;
