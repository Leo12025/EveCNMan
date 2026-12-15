import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CorpAccessService } from './corp-access.service';
import { CorpAccessController } from './corp-access.controller';
import { CorpPermissionGuard } from './corp-permission.guard';
import { EveAccount } from '../common/entities/eve-account.entity';
import { Membership } from '../common/entities/membership.entity';
import { Organization } from '../common/entities/organization.entity';
import { CorpGrant } from '../common/entities/corp-grant.entity';
import { CorpGrantAudit } from '../common/entities/corp-grant-audit.entity';
import { EveAccountToken } from '../common/entities/eve-account-token.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([CorpGrant, CorpGrantAudit, EveAccount, EveAccountToken, Membership, Organization]),
  ],
  controllers: [CorpAccessController],
  providers: [CorpAccessService, CorpPermissionGuard],
  exports: [CorpAccessService, CorpPermissionGuard],
})
export class CorpAccessModule {}
