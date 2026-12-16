import { Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** 军团挂单台账：创建条目（本地登记，不代表真实 ESI 下单） */
export class CreateOrderDto {
  @IsInt()
  @Min(1)
  orgId: number;

  @IsIn(['corporation', 'character', 'alliance'])
  orgType: string;

  @IsInt()
  @Min(0)
  typeId: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  typeName?: string;

  @IsInt()
  @Min(0)
  regionId: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  regionName?: string;

  @IsIn(['buy', 'sell'])
  side: 'buy' | 'sell';

  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  price: number;

  @IsInt()
  @Min(1)
  volumeRemain: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  volumeTotal?: number;

  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  watchPrice?: number;

  @IsOptional()
  @IsIn(['open', 'closed', 'cancelled'])
  state?: 'open' | 'closed' | 'cancelled';
}

/** 撤单：orgId 供 CorpPermissionGuard 从 body 读取校验 */
export class CancelOrderDto {
  @IsInt()
  @Min(1)
  orgId: number;
}

/** 挂单列表：支持按组织/方向/状态/物品/区域/价格区间/时间筛选 */
export class ListOrdersDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  orgId?: number;

  @IsOptional()
  @IsIn(['buy', 'sell'])
  side?: string;

  @IsOptional()
  @IsIn(['open', 'closed', 'cancelled'])
  state?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  typeId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  regionId?: number;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  orgType?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  minPrice?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  maxPrice?: number;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

/** 价格监控目标；watchPrice 为到价提醒阈值（最优卖价 <= 该值时告警） */
export class CreateWatchDto {
  @IsInt()
  @Min(1)
  orgId: number;

  @IsInt()
  @Min(0)
  typeId: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  typeName?: string;

  @IsInt()
  @Min(0)
  regionId: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  regionName?: string;

  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  watchPrice?: number;
}

/** 从 ESI 角色/军团订单导入到本地挂单台账 */
export class ImportOrdersDto {
  @IsIn(['character', 'corporation', 'all'])
  source: 'character' | 'corporation' | 'all';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  orgId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  accountId?: number;
}

/** 订单统计筛选（与列表口径保持一致） */
export class OrderStatsDto extends ListOrdersDto {}

/** 建筑市场挂单查询（token 取当前用户绑定的角色） */
export class StructureOrdersDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  accountId?: number;
}
