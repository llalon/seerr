import { MediaStatus, RequestBoostStatus } from '@server/constants/media';
import type Media from '@server/entity/Media';
import type { RequestBoostResponse } from '@server/interfaces/api/requestInterfaces';
import type { DownloadingItem } from '@server/lib/downloadtracker';

export const getRequestDownloadStatus = (
  downloadStatus: DownloadingItem[] | undefined,
  seasonNumbers: number[]
): DownloadingItem[] => {
  const items = downloadStatus ?? [];

  if (!seasonNumbers.length) {
    return items;
  }

  return items.filter(
    (item) => item.episode && seasonNumbers.includes(item.episode.seasonNumber)
  );
};

export const refreshIntervalHelper = (
  downloadItem: {
    downloadStatus: DownloadingItem[] | undefined;
    downloadStatus4k: DownloadingItem[] | undefined;
  },
  timer: number
) => {
  if (
    (downloadItem.downloadStatus ?? []).length > 0 ||
    (downloadItem.downloadStatus4k ?? []).length > 0
  ) {
    return timer;
  } else {
    return 0;
  }
};

export const mediaRefreshInterval = (
  media: Media | undefined,
  sawDownload: { current: boolean },
  timer: number
) => {
  if (
    refreshIntervalHelper(
      {
        downloadStatus: media?.downloadStatus,
        downloadStatus4k: media?.downloadStatus4k,
      },
      timer
    )
  ) {
    sawDownload.current = true;
    return timer;
  }

  // The queue empties before the media turns available, and briefly on every sync reset
  const processing = [media, ...(media?.seasons ?? [])].some(
    (item) =>
      item?.status === MediaStatus.PROCESSING ||
      item?.status4k === MediaStatus.PROCESSING
  );

  return sawDownload.current && processing ? timer : 0;
};

export const boostRefreshInterval = (
  boosts: Pick<RequestBoostResponse, 'status' | 'waitingForItem'>[] | undefined
): number => {
  if (
    boosts?.some(
      ({ status, waitingForItem }) =>
        status === RequestBoostStatus.APPROVED && !waitingForItem
    )
  ) {
    return 2000;
  }

  // Pending reviews and items awaiting discovery can change in the background.
  return boosts?.some(
    ({ status }) =>
      status === RequestBoostStatus.PENDING ||
      status === RequestBoostStatus.APPROVED
  )
    ? 15000
    : 0;
};
