import { Body, Controller, Delete, ForbiddenException, Get, Optional, Param, Post, Query, Redirect, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { AuthSettingsService, type LoginFeature } from './auth-settings.service';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import {
  CallbackUrlDto,
  MockLoginDto,
  PasswordLoginDto,
  RegisterDto,
  SetPasswordDto,
  SsoLoginDto,
  SwitchToPlatformDto,
} from './dto/auth.dto';

@Throttle({ default: { limit: 10, ttl: 60_000 } })
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Optional() private readonly settings?: AuthSettingsService,
  ) {}

  /** 后台关闭的登录方式在服务端直接拒绝，不能只靠前端隐藏入口 */
  private async assertEnabled(feature: LoginFeature) {
    if (!this.settings || (await this.settings.isEnabled(feature))) return;
    throw new ForbiddenException('该登录方式已在后台关闭');
  }

  private async buildAuthorization(
    scope: string,
    scopesParam: string | undefined,
    modeParam: 'personal' | 'corp' | 'both' | undefined,
    actorUserId?: number,
  ) {
    const kind: 'personal' | 'corp' = modeParam === 'both' || modeParam === 'corp' ? 'corp' : scope === 'corp' ? 'corp' : 'personal';
    const scopes = scopesParam
      ? scopesParam.split(',').map((s) => s.trim()).filter(Boolean)
      : undefined;
    const { url, state, kind: tokenKind, mode } = await this.auth.buildAuthorizeUrl(kind, scopes, modeParam, actorUserId);
    const hint =
      mode === 'both'
        ? '本次为全量授权：同时写入军团 Token 与个人 Token，完成后复制地址栏完整 URL 粘贴到输入框。'
        : mode === 'corp'
          ? '本次仅写入军团 Token；授权完成后复制地址栏完整 URL 粘贴到输入框。'
          : '本次仅写入个人 Token；授权完成后复制地址栏完整 URL 粘贴到输入框。';
    return {
      url,
      state,
      hint,
      scope: kind,
      tokenKind,
      mode,
      scopeCount: scopes?.length ?? this.auth.personalScopes.length,
    };
  }

  /**
   * 获取 SSO 授权地址（未登录登录页使用）。
   * scope=personal 个人授权（默认，登录/绑定角色）；scope=corp 军团授权（个人 scope + 军团管理 scope）
   */
  @Get('authorize-url')
  async authorizeUrl(
    @Query('scope') scope = 'personal',
    @Query('scopes') scopesParam?: string,
    @Query('mode') modeParam?: 'personal' | 'corp' | 'both',
  ) {
    await this.assertEnabled('esi');
    return this.buildAuthorization(scope, scopesParam, modeParam);
  }

  /** 已登录用户在设置页发起授权：state 绑定当前平台身份，回调后保持原会话 */
  @UseGuards(JwtAuthGuard)
  @Get('bind-authorize-url')
  async bindAuthorizeUrl(
    @CurrentUser() user: AuthUser,
    @Query('scope') scope = 'personal',
    @Query('scopes') scopesParam?: string,
    @Query('mode') modeParam?: 'personal' | 'corp' | 'both',
  ) {
    return this.buildAuthorization(scope, scopesParam, modeParam, user.sub);
  }

  /** scope 注册表 / 默认模板 / 分类说明（前端权限勾选界面） */
  @Get('scopes')
  scopes() {
    return this.auth.scopeCatalog();
  }

  /** SSO 回调（仅当应用允许自定义 redirect_uri 时由本后端直接接收） */
  @Get('callback')
  @Redirect()
  async callback(@Query('code') code: string, @Query('state') state: string) {
    const front = (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '');
    if (!code) return { url: `${front}/#/login?error=missing_code` };
    try {
      const { mode, scopes, actorUserId } = this.auth.verifySsoState(state);
      // 已登录用户的二次授权（绑定角色）不受前台 ESI 登录开关限制
      if (!actorUserId) await this.assertEnabled('esi');
      const tokens = await this.auth.exchangeCode(code);
      const verify = await this.auth.verifyCharacter(tokens.accessToken);
      if (actorUserId) {
        // 已登录用户的重新授权：只更新其名下角色与 token，保持原平台会话不变
        await this.auth.bindVerifiedCharacter(actorUserId, verify, tokens, mode, scopes);
        return { url: `${front}/#/settings?auth=done` };
      }
      const token = await this.auth.loginWithCharacter(verify, tokens, undefined, mode, scopes);
      // token 放在 hash 中，避免进入服务端访问日志与 Referer
      return { url: `${front}/#/callback?token=${token}&name=${encodeURIComponent(verify.CharacterName)}` };
    } catch {
      return { url: `${front}/#/login?error=exchange_failed` };
    }
  }

  /** 粘贴授权回调 URL 绑定角色到当前用户 */
  @UseGuards(JwtAuthGuard)
  @Post('bind-code')
  bindCode(@CurrentUser() user: AuthUser, @Body() dto: CallbackUrlDto) {
    return this.auth.bindCharacterToUser(user.sub, dto.url);
  }

  /** 当前用户的角色绑定列表（含 token 状态） */
  @UseGuards(JwtAuthGuard)
  @Get('accounts')
  accounts(@CurrentUser() user: AuthUser) {
    return this.auth.accountsOf(user.sub);
  }

  /** 解绑角色 */
  @UseGuards(JwtAuthGuard)
  @Delete('accounts/:id')
  unbind(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.auth.unbindAccount(user.sub, Number(id));
  }

  /** 手动刷新角色 token */
  @UseGuards(JwtAuthGuard)
  @Post('accounts/:id/refresh')
  refresh(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body?: { kind?: 'personal' | 'corp' }) {
    return this.auth.refreshAccountTokenById(user.sub, Number(id), body?.kind);
  }

  /** 公开注册平台账号：注册后即为平台登录主体，默认 member */
  @Post('register')
  async register(@Body() dto: RegisterDto) {
    await this.assertEnabled('register');
    return this.auth.register(dto.username, dto.password);
  }

  /** 平台账号登录（用户名 + 密码） */
  @Post('login')
  async login(@Body() dto: PasswordLoginDto) {
    await this.assertEnabled('password');
    return this.auth.loginWithPassword(dto.username, dto.password);
  }

  /** EVE 角色身份切换到其归属的平台账号（验证平台账号密码） */
  @UseGuards(JwtAuthGuard)
  @Post('switch-to-platform')
  switchToPlatform(@CurrentUser() user: AuthUser, @Body() dto: SwitchToPlatformDto) {
    return this.auth.switchToPlatform(user.sub, dto.username, dto.password);
  }

  /** 未登录 EVE 角色授权登录（ESI）：可附平台账号密码，把角色关联到已有账号 */
  @Post('sso-login')
  async ssoLogin(@Body() dto: SsoLoginDto) {
    await this.assertEnabled('esi');
    return this.auth.ssoLogin(dto.url, { username: dto.username, password: dto.password });
  }

  /** 演示登录（仅本地开发环境可用） */
  @Post('mock-login')
  async mockLogin(@Body() dto: MockLoginDto) {
    return this.auth.mockLogin(dto.username);
  }

  /** 当前登录用户信息 */
  @UseGuards(JwtAuthGuard)
  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user.sub);
  }

  /** 平台账号自助设置或修改密码（EVE 角色授权自动建号首次设置无需当前密码） */
  @UseGuards(JwtAuthGuard)
  @Post('set-password')
  setPassword(@CurrentUser() user: AuthUser, @Body() dto: SetPasswordDto) {
    return this.auth.setPassword(user.sub, dto.currentPassword, dto.newPassword);
  }
}
