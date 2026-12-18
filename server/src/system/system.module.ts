import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SystemController } from './system.controller';
import { SystemService } from './system.service';
import { EveAccount } from '../common/entities/eve-account.entity';
import { SyncLog } from '../common/entities/sync-log.entity';
import { EsiWriteAudit } from '../common/entities/esi-write-audit.entity';
import { CorpGrantAudit } from '../common/entities/corp-grant-audit.entity';
import { Notification } from '../notify/notification.entity';
import { PushQueueItem } from '../notify/push-queue.entity';
import { AssetLog } from '../assets/asset-log.entity';
import { StructureAlert } from '../structures/structure-alert.entity';
import { VisitorAlert } from '../visitor-alerts/visitor-alert.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      EveAccount,
      SyncLog,
      EsiWriteAudit,
      CorpGrantAudit,
      Notification,
      PushQueueItem,
      AssetLog,
      StructureAlert,
      VisitorAlert,
    ]),
  ],
  controllers: [SystemController],
  providers: [SystemService],
})
export class SystemModule {}
