import { MediaRequestStatus, MediaStatus } from '@server/constants/media';
import { canBoostRequest } from '@server/lib/boostEligibility';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

describe('Request boost eligibility', () => {
  it('allows completed requests for partially available series in the requested quality', () => {
    const request = { status: MediaRequestStatus.COMPLETED, is4k: false };
    const media = {
      status: MediaStatus.PARTIALLY_AVAILABLE,
      status4k: MediaStatus.AVAILABLE,
    };

    assert.equal(canBoostRequest(request, media), true);
    assert.equal(canBoostRequest({ ...request, is4k: true }, media), false);
    assert.equal(
      canBoostRequest(
        { ...request, is4k: true },
        {
          status: MediaStatus.AVAILABLE,
          status4k: MediaStatus.PARTIALLY_AVAILABLE,
        }
      ),
      true
    );
  });

  it('keeps pending, declined and completed requests for unavailable media ineligible', () => {
    for (const status of [
      MediaRequestStatus.PENDING,
      MediaRequestStatus.DECLINED,
    ]) {
      assert.equal(
        canBoostRequest(
          { status, is4k: false },
          {
            status: MediaStatus.PARTIALLY_AVAILABLE,
            status4k: MediaStatus.UNKNOWN,
          }
        ),
        false
      );
    }
    assert.equal(
      canBoostRequest(
        { status: MediaRequestStatus.COMPLETED, is4k: false },
        {
          status: MediaStatus.UNKNOWN,
          status4k: MediaStatus.UNKNOWN,
        }
      ),
      false
    );
  });
});
