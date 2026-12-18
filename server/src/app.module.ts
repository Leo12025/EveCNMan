import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { join } from 'path';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppController } from './app.controller';
import { CommonModule } from './common/common.module';
import { AuthModule } from './auth/auth.module';
import { OrgsModule } from './orgs/orgs.module';
import { MembersModule } from './members/members.module';
import { EsiModule } from './esi/esi.module';
import { EsiExtraModule } from './esi-extra/esi-extra.module';
import { EsiWriteModule } from './esi/esi-write.module';
import { UniverseModule } from './universe/universe.module';
import { SkillsModule } from './skills/skills.module';
import { KillmailModule } from './killmail/killmail.module';
import { VisitorAlertModule } from './visitor-alerts/visitor-alert.module';
import { AssetsModule } from './assets/assets.module';
import { TaxesModule } from './taxes/taxes.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { WalletsModule } from './wallets/wallets.module';
import { StructuresModule } from './structures/structures.module';
import { StructureAlertModule } from './structures/structure-alert.module';
import { SystemModule } from './system/system.module';
import { FinanceModule } from './finance/finance.module';
import { MarketModule } from './market/market.module';
import { ContractsModule } from './contracts/contracts.module';
import { IndustryModule } from './industry/industry.module';
import { SrpModule } from './srp/srp.module';
import { FleetModule } from './fleet/fleet.module';
import { DiplomacyModule } from './diplomacy/diplomacy.module';
import { NotifyModule } from './notify/notify.module';
import { CorpAccessModule } from './access/corp-access.module';
import { SearchModule } from './search/search.module';
import { DogmaModule } from './dogma/dogma.module';
import { FittingsModule } from './fittings/fittings.module';
import { DataSyncModule } from './data-sync/data-sync.module';
import { NewsModule } from './news/news.module';
import entities from './common/entities';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }]),
    ScheduleModule.forRoot(),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        // 开发期默认自动建表；生产必须显式设置 DB_SYNCHRONIZE=true 才会启用
        const synchronize =
          process.env.NODE_ENV === 'production'
            ? config.get<string>('DB_SYNCHRONIZE') === 'true'
            : config.get<string>('DB_SYNCHRONIZE') !== 'false';
        return {
          // 默认使用 SQLite，开箱即用。生产环境可将此处切换为 postgres：
          // type: 'postgres', host, port, username, password, database 等，
          // 并安装 @nestjs/typeorm 对应的 pg 驱动，关闭 synchronize 启用迁移。
          type: 'better-sqlite3' as const,
          database: config.get<string>('DB_PATH', 'eveman.db') as string,
          entities,
          synchronize,
          migrations: [join(__dirname, 'database/migrations/*{.ts,.js}')],
          // 生产默认自动执行未应用的 migration；DB_SYNCHRONIZE=true 时不重复建表
          migrationsRun:
            process.env.NODE_ENV === 'production' &&
            !synchronize &&
            config.get<string>('DB_MIGRATIONS_RUN') !== 'false',
          autoLoadEntities: true,
        };
      },
    }),
    CommonModule,
    CorpAccessModule,
    AuthModule,
    OrgsModule,
    MembersModule,
    EsiModule,
    EsiExtraModule,
    EsiWriteModule,
    UniverseModule,
    SkillsModule,
    KillmailModule,
    VisitorAlertModule,
    AssetsModule,
    TaxesModule,
    DashboardModule,
    WalletsModule,
    StructuresModule,
    StructureAlertModule,
    SystemModule,
    FinanceModule,
    MarketModule,
    ContractsModule,
    IndustryModule,
    SrpModule,
    FleetModule,
    DiplomacyModule,
    NotifyModule,
    SearchModule,
    DogmaModule,
    FittingsModule,
    DataSyncModule,
    NewsModule,
  ],
  controllers: [AppController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
