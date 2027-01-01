import type {
  PointSourceType,
  PointTransactionType,
} from '@server/entity/PointTransaction';
import type { PointsSettings } from '@server/lib/points/config';
import type { PaginatedResponse } from './common';

export interface PointsBalanceResponse extends PointsSettings {
  balance: number;
}

export interface PointTransactionResponse {
  id: number;
  userId: number;
  amount: number;
  type: PointTransactionType;
  sourceType: PointSourceType | null;
  sourceId: number | null;
  refundOfId: number | null;
  createdBy: number | null;
  description: string | null;
  createdAt: Date;
}

export interface PointsTransactionsResponse extends PaginatedResponse {
  results: PointTransactionResponse[];
}

export interface PointsAdjustmentBody {
  amount: number;
  description?: string;
}

export interface PointsAdjustmentResponse {
  transaction: PointTransactionResponse;
  balance: number;
}
