import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UniverseController } from './universe.controller';
import { UniverseService } from './universe.service';
import { MapService } from './map.service';
import { EsiModule } from '../esi/esi.module';
import { UniverseName, UniverseSystem, UniverseStargate } from '../common/entities';

@Module({
  imports: [EsiModule, TypeOrmModule.forFeature([UniverseName, UniverseSystem, UniverseStargate])],
  controllers: [UniverseController],
  providers: [UniverseService, MapService],
  exports: [UniverseService, MapService],
})
export class UniverseModule {}
