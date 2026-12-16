import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SyncLog } from '../common/entities/sync-log.entity';
import { UniverseModule } from '../universe/universe.module';
import { MarketModule } from '../market/market.module';
import { KillmailModule } from '../killmail/killmail.module';
import { EsiModule } from '../esi/esi.module';
import { DataSyncService } from './data-sync.service';
import { DataSyncScheduler } from './data-sync.scheduler';
import { DataSyncController } from './data-sync.controller';

/**
 * 统一同步模块：系统字典 / KB / 玩家数据 / 公开情报的定时与快速同步编排。
 * EsiModule 为全局模块，EsiSyncService 可直接注入。
 */
@Module({
  imports: [
    EsiModule,
    UniverseModule,
    MarketModule,
    KillmailModule,
    TypeOrmModule.forFeature([SyncLog]),
  ],
  controllers: [DataSyncController],
  providers: [DataSyncService, DataSyncScheduler],
  exports: [DataSyncService],
})
export class DataSyncModule {}
