import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AssetsService } from './assets.service';
import { AssetsController } from './assets.controller';
import { AssetLog } from './asset-log.entity';
import { MaterialNeed } from './material-need.entity';
import { Asset } from '../common/entities/asset.entity';
import { EveAccount, Organization } from '../common/entities';
import { AuthModule } from '../auth/auth.module';
import { CorpAccessModule } from '../access/corp-access.module';

@Module({
  imports: [AuthModule, CorpAccessModule, TypeOrmModule.forFeature([AssetLog, MaterialNeed, Asset, EveAccount, Organization])],
  controllers: [AssetsController],
  providers: [AssetsService],
})
export class AssetsModule {}
