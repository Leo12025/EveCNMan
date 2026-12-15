import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { OrgsService, CreateOrgDto } from './orgs.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { CorpPermissionGuard } from '../access/corp-permission.guard';
import { RequireCorpPermission } from '../access/corp-permission.decorator';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('orgs')
export class OrgsController {
  constructor(private readonly orgs: OrgsService) {}

  /** 组织列表：管理员全量；普通用户仅可见自己角色所属（含军团授权放开的）组织 */
  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query('managedOnly') managedOnly?: string,
    @Query('type') type?: string,
    @Query('search') search?: string,
  ) {
    return this.orgs.list(
      { managedOnly: managedOnly === 'true', type: type as any, search },
      { sub: user.sub, role: user.role },
    );
  }

  /** 组织树：范围同列表，且树内成员也按可见范围过滤 */
  @Get('tree')
  tree(@CurrentUser() user: AuthUser, @Query('managedOnly') managedOnly?: string) {
    return this.orgs.tree(managedOnly !== 'false', { sub: user.sub, role: user.role });
  }

  @Get('my')
  my(@CurrentUser() user: AuthUser) {
    return this.orgs.myOrgs(user.sub);
  }

  /** 组织详情：普通用户仅可查看可见范围内的组织 */
  @Get(':id')
  detail(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.orgs.detail(Number(id), { sub: user.sub, role: user.role });
  }

  @Post()
  @Roles('admin')
  create(@Body() dto: CreateOrgDto) {
    return this.orgs.create(dto);
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('org:update', { orgParam: 'id', orgSource: 'params' })
  update(@Param('id') id: string, @Body() patch: Partial<CreateOrgDto>) {
    return this.orgs.update(Number(id), patch);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('org:update', { orgParam: 'id', orgSource: 'params' })
  remove(@Param('id') id: string) {
    return this.orgs.remove(Number(id));
  }
}
