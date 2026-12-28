import { MediaType } from '@server/constants/media';
import { hasPermission, Permission } from '@server/lib/permissions';

export enum BoostPermission {
  BOOST = 1 << 0,
  BOOST_MOVIE = 1 << 1,
  BOOST_TV = 1 << 2,
  BOOST_4K = 1 << 3,
  BOOST_4K_MOVIE = 1 << 4,
  BOOST_4K_TV = 1 << 5,
  SUPER_BOOST = 1 << 6,
  SUPER_BOOST_MOVIE = 1 << 7,
  SUPER_BOOST_TV = 1 << 8,
  SUPER_BOOST_4K = 1 << 9,
  SUPER_BOOST_4K_MOVIE = 1 << 10,
  SUPER_BOOST_4K_TV = 1 << 11,
  AUTO_APPROVE_BOOST = 1 << 12,
  AUTO_APPROVE_BOOST_MOVIE = 1 << 13,
  AUTO_APPROVE_BOOST_TV = 1 << 14,
  AUTO_APPROVE_BOOST_4K = 1 << 15,
  AUTO_APPROVE_BOOST_4K_MOVIE = 1 << 16,
  AUTO_APPROVE_BOOST_4K_TV = 1 << 17,
  AUTO_APPROVE_SUPER_BOOST = 1 << 18,
  AUTO_APPROVE_SUPER_BOOST_MOVIE = 1 << 19,
  AUTO_APPROVE_SUPER_BOOST_TV = 1 << 20,
  AUTO_APPROVE_SUPER_BOOST_4K = 1 << 21,
  AUTO_APPROVE_SUPER_BOOST_4K_MOVIE = 1 << 22,
  AUTO_APPROVE_SUPER_BOOST_4K_TV = 1 << 23,
}

export const boostPermissionGroups = {
  boost: [
    [
      BoostPermission.BOOST,
      BoostPermission.BOOST_MOVIE,
      BoostPermission.BOOST_TV,
    ],
    [
      BoostPermission.BOOST_4K,
      BoostPermission.BOOST_4K_MOVIE,
      BoostPermission.BOOST_4K_TV,
    ],
  ],
  superBoost: [
    [
      BoostPermission.SUPER_BOOST,
      BoostPermission.SUPER_BOOST_MOVIE,
      BoostPermission.SUPER_BOOST_TV,
    ],
    [
      BoostPermission.SUPER_BOOST_4K,
      BoostPermission.SUPER_BOOST_4K_MOVIE,
      BoostPermission.SUPER_BOOST_4K_TV,
    ],
  ],
  autoApproveBoost: [
    [
      BoostPermission.AUTO_APPROVE_BOOST,
      BoostPermission.AUTO_APPROVE_BOOST_MOVIE,
      BoostPermission.AUTO_APPROVE_BOOST_TV,
    ],
    [
      BoostPermission.AUTO_APPROVE_BOOST_4K,
      BoostPermission.AUTO_APPROVE_BOOST_4K_MOVIE,
      BoostPermission.AUTO_APPROVE_BOOST_4K_TV,
    ],
  ],
  autoApproveSuperBoost: [
    [
      BoostPermission.AUTO_APPROVE_SUPER_BOOST,
      BoostPermission.AUTO_APPROVE_SUPER_BOOST_MOVIE,
      BoostPermission.AUTO_APPROVE_SUPER_BOOST_TV,
    ],
    [
      BoostPermission.AUTO_APPROVE_SUPER_BOOST_4K,
      BoostPermission.AUTO_APPROVE_SUPER_BOOST_4K_MOVIE,
      BoostPermission.AUTO_APPROVE_SUPER_BOOST_4K_TV,
    ],
  ],
} as const;

export type BoostPermissionGroup = keyof typeof boostPermissionGroups;
export const MAX_BOOST_PERMISSIONS = (1 << 24) - 1;

export function isBoostPermissions(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAX_BOOST_PERMISSIONS
  );
}

export function hasBoostPermission(
  user: { permissions: number; boostPermissions?: number },
  group: BoostPermissionGroup,
  type: MediaType,
  is4k: boolean
): boolean {
  const [all, movie, tv] = boostPermissionGroups[group][is4k ? 1 : 0];
  const matching = all | (type === MediaType.MOVIE ? movie : tv);
  return (
    hasPermission(Permission.ADMIN, user.permissions) ||
    ((user.boostPermissions ?? 0) & matching) !== 0
  );
}
