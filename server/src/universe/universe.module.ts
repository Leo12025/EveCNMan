import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UniverseController } from './universe.controller';
import { UniverseService } from './universe.service';
import { MapService } from './map.service';
import { EsiModule } from '../esi/esi.module';
import { NotifyModule } from '../notify/notify.module';
import { UniverseName, UniverseSystem, UniverseStargate, UniverseType, UniverseGroup, UniverseCategory, UniverseTypeEffect } from '../common/entities';

@Module({
  imports: [EsiModule, NotifyModule, TypeOrmModule.forFeature([UniverseName, UniverseSystem, UniverseStargate, UniverseType, UniverseGroup, UniverseCategory, UniverseTypeEffect])],
  controllers: [UniverseController],
  providers: [UniverseService, MapService],
  exports: [UniverseService, MapService],
})
export class UniverseModule {}
