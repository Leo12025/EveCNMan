import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthService } from './auth.service';
import { AuthSettingsService } from './auth-settings.service';
import { AuthController } from './auth.controller';
import { UserController } from './user.controller';
import { JwtStrategy } from './jwt.strategy';
import { User } from '../common/entities/user.entity';
import { EveAccount } from '../common/entities/eve-account.entity';
import { EveAccountToken } from '../common/entities/eve-account-token.entity';
import { AppSetting } from '../common/entities/app-setting.entity';
import { EsiModule } from '../esi/esi.module';
import { CorpAccessModule } from '../access/corp-access.module';
import { requireSecret } from '../common/env.util';

@Module({
  imports: [
    PassportModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: () => ({
        secret: requireSecret('JWT_SECRET', 'eveman-local-dev-jwt-secret'),
        signOptions: { expiresIn: '7d' },
      }),
    }),
    TypeOrmModule.forFeature([User, EveAccount, EveAccountToken, AppSetting]),
    EsiModule,
    CorpAccessModule,
  ],
  controllers: [AuthController, UserController],
  providers: [AuthService, AuthSettingsService, JwtStrategy],
  exports: [AuthService, AuthSettingsService, JwtModule],
})
export class AuthModule {}
