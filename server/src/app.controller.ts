import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { AuthService } from './auth/auth.service';
import { AuthSettingsService, type LoginSettings } from './auth/auth-settings.service';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { Roles } from './common/decorators/roles.decorator';

@Controller()
export class AppController {
  constructor(
    private readonly auth: AuthService,
    private readonly settings: AuthSettingsService,
  ) {}

  /** 平台配置状态（前端设置页展示） */
  @Get('config')
  async config() {
    return {
      ...(await this.settings.all()),
      ssoConfigured: this.auth.ssoConfigured,
      // 官方无申请渠道：默认复用官方 ESI 网页自带 client_id，开箱即用
      defaultClient: this.auth.defaultClient,
      clientId: this.auth.clientId,
      scopes: this.auth.scopes,
      personalScopes: this.auth.personalScopes,
      corpScopes: this.auth.corpScopes,
      esiBase: process.env.EVE_ESI_BASE_URL || 'https://ali-esi.evepc.163.com',
      callbackUrl: process.env.EVE_SSO_CALLBACK_URL || 'http://localhost:3000/api/auth/callback',
      allowMock: this.auth.allowMock,
      version: '0.3.0',
    };
  }

  /** 管理员：开启/关闭前台登录方式（持久化到 app_settings） */
  @Put('config')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  updateConfig(@Body() body: Partial<LoginSettings>) {
    return this.settings.update(body);
  }
}
