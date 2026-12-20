import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AppSetting } from '../common/entities/app-setting.entity';

/** 后台可开关的登录方式 */
export type LoginFeature = 'esi' | 'password' | 'register';

export interface LoginSettings {
  esiLoginEnabled: boolean;
  passwordLoginEnabled: boolean;
  registrationEnabled: boolean;
}

const KEY_PREFIX = 'auth.login.';
const DEFAULTS: Record<LoginFeature, boolean> = { esi: true, password: true, register: true };

/** 未写入数据库时可用环境变量设定初始值，默认全部开启以保持现有行为 */
function envDefault(feature: LoginFeature): boolean {
  const raw = process.env[`AUTH_LOGIN_${feature.toUpperCase()}_ENABLED`];
  return raw === undefined ? DEFAULTS[feature] : raw !== 'false';
}

@Injectable()
export class AuthSettingsService {
  constructor(
    @InjectRepository(AppSetting) private readonly settings: Repository<AppSetting>,
  ) {}

  async isEnabled(feature: LoginFeature): Promise<boolean> {
    const row = await this.settings.findOne({ where: { key: KEY_PREFIX + feature } });
    return row ? row.value !== 'false' : envDefault(feature);
  }

  async all(): Promise<LoginSettings> {
    const [esi, password, register] = await Promise.all([
      this.isEnabled('esi'),
      this.isEnabled('password'),
      this.isEnabled('register'),
    ]);
    return {
      esiLoginEnabled: esi,
      passwordLoginEnabled: password,
      registrationEnabled: register,
    };
  }

  async update(patch: Partial<LoginSettings>): Promise<LoginSettings> {
    const entries: Array<[LoginFeature, unknown]> = [
      ['esi', patch.esiLoginEnabled],
      ['password', patch.passwordLoginEnabled],
      ['register', patch.registrationEnabled],
    ];
    for (const [, value] of entries) {
      if (value !== undefined && typeof value !== 'boolean') {
        throw new BadRequestException('登录开关必须为布尔值');
      }
    }
    for (const [feature, value] of entries) {
      if (value === undefined) continue;
      await this.settings.save(
        this.settings.create({ key: KEY_PREFIX + feature, value: String(value) }),
      );
    }
    return this.all();
  }
}
