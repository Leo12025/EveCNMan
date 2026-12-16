/** 合同列表筛选条件（全部可选） */
export interface ContractQuery {
  status?: string;
  type?: string;
  ownerType?: string;
  ownerId?: number;
  keyword?: string;
  dateFrom?: string;
  dateTo?: string;
  minValue?: number;
  maxValue?: number;
  page?: number;
  pageSize?: number;
}

/** 合同同步结果的领域计数 */
export interface ContractSyncCounts {
  contracts: number;
  items: number;
  bids: number;
  failed: number;
}
