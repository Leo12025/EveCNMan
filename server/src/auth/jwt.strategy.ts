import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../common/entities/user.entity';
import { requireSecret } from '../common/env.util';
import { roleForSession } from './account.util';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(@InjectRepository(User) private readonly users: Repository<User>) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: requireSecret('JWT_SECRET', 'eveman-local-dev-jwt-secret'),
    });
  }

  async validate(payload: { sub: number; username: string; role: string; kind?: string }) {
    // 回查 DB 最新角色：角色变更后旧 token 立即按新权限生效，无需重新登录
    const user = await this.users.findOne({ where: { id: payload.sub } });
    if (!user) throw new UnauthorizedException('用户不存在');
    if (!user.isActive) throw new UnauthorizedException('账号已停用，请联系管理员');
    return {
      sub: user.id,
      username: user.username,
      kind: user.kind,
      role: roleForSession(user.kind, user.role),
    };
  }
}
