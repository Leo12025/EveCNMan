import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { VisitorAlertController } from './visitor-alert.controller';
import { VisitorAlertService } from './visitor-alert.service';
import { VisitorAlert } from './visitor-alert.entity';
import { VisitorRule } from './visitor-rule.entity';
import { Diplomacy, Membership } from '../common/entities';
import { EsiModule } from '../esi/esi.module';
import { UniverseModule } from '../universe/universe.module';
import { NotifyModule } from '../notify/notify.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([VisitorAlert, VisitorRule, Diplomacy, Membership]),
    EsiModule,
    UniverseModule,
    NotifyModule,
  ],
  controllers: [VisitorAlertController],
  providers: [VisitorAlertService],
  exports: [VisitorAlertService],
})
export class VisitorAlertModule {}
