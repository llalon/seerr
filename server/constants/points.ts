export const MAX_POINTS = 2147483647;

export enum PointTransactionType {
  GRANT = 'grant',
  DEDUCTION = 'deduction',
  CHARGE = 'charge',
  REFUND = 'refund',
}

export enum PointSourceType {
  REQUEST = 'request',
  BOOST = 'boost',
  SUPER_BOOST = 'superBoost',
}
