import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EsiWriteController } from './esi-write.controller';
import { EsiWriteService } from './esi-write.service';
import { EsiWriteGuard } from '../common/guards/esi-write.guard';
import { EsiModule } from './esi.module';
import { EsiWriteAudit, EsiWriteFlag, EveAccount, Membership } from '../common/entities';

@Module({
  imports: [
    EsiModule,
    TypeOrmModule.forFeature([EsiWriteFlag, EsiWriteAudit, EveAccount, Membership]),
  ],
  controllers: [EsiWriteController],
  providers: [EsiWriteService, EsiWriteGuard],
  exports: [EsiWriteService],
})
export class EsiWriteModule {}
