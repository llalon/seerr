import { MediaType } from '@server/constants/media';
import {
  BoostPermission,
  hasBoostPermission,
  isBoostPermissions,
  MAX_BOOST_PERMISSIONS,
} from '@server/lib/boostPermissions';
import { Permission } from '@server/lib/permissions';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

describe('Boost permissions', () => {
  it('keeps boost and regular permission masks independent', () => {
    const user = {
      permissions: Permission.REQUEST,
      boostPermissions: BoostPermission.BOOST_MOVIE,
    };
    assert.equal(
      hasBoostPermission(user, 'boost', MediaType.MOVIE, false),
      true
    );
    assert.equal(hasBoostPermission(user, 'boost', MediaType.TV, false), false);
    assert.equal(
      hasBoostPermission(user, 'boost', MediaType.MOVIE, true),
      false
    );
    assert.equal(
      hasBoostPermission(user, 'superBoost', MediaType.MOVIE, false),
      false
    );
    assert.equal(
      hasBoostPermission(user, 'autoApproveBoost', MediaType.MOVIE, false),
      false
    );
  });

  it('grants both media types through the matching parent permission', () => {
    const user = {
      permissions: Permission.NONE,
      boostPermissions: BoostPermission.SUPER_BOOST_4K,
    };
    assert.equal(
      hasBoostPermission(user, 'superBoost', MediaType.MOVIE, true),
      true
    );
    assert.equal(
      hasBoostPermission(user, 'superBoost', MediaType.TV, true),
      true
    );
    assert.equal(
      hasBoostPermission(user, 'superBoost', MediaType.TV, false),
      false
    );
  });

  it('only bypasses boost checks for a regular admin', () => {
    assert.equal(
      hasBoostPermission(
        { permissions: Permission.ADMIN },
        'autoApproveSuperBoost',
        MediaType.TV,
        true
      ),
      true
    );
    assert.equal(
      hasBoostPermission(
        { permissions: Permission.MANAGE_REQUESTS },
        'autoApproveSuperBoost',
        MediaType.TV,
        true
      ),
      false
    );
  });

  it('validates the independent permission mask', () => {
    assert.equal(isBoostPermissions(0), true);
    assert.equal(isBoostPermissions(MAX_BOOST_PERMISSIONS), true);
    for (const invalid of [-1, MAX_BOOST_PERMISSIONS + 1, 0.5, '2', null]) {
      assert.equal(isBoostPermissions(invalid), false);
    }
  });
});
