import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { UniverseService } from './universe.service';
import { MapService } from './map.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('universe')
export class UniverseController {
  constructor(
    private readonly universe: UniverseService,
    private readonly map: MapService,
  ) {}

  @Get('resolve')
  resolve(@Query('ids') ids: string) {
    const list = (ids || '').split(/[,\s]+/).map(Number).filter((n) => Number.isFinite(n) && n > 0);
    return this.universe.resolve(list);
  }

  @Get('search')
  search(@Query('q') q: string, @Query('category') category: string) {
    return this.universe.search(q, category);
  }

  @Get('global-search')
  globalSearch(@Query('q') q: string, @Query('limit') limit = '8') {
    return this.universe.globalSearch(q || '', Number(limit));
  }

  @Get('stats')
  stats() {
    return this.universe.stats();
  }

  @Get('types')
  types(
    @Query('q') q: string,
    @Query('groupId') groupId: string,
    @Query('categoryId') categoryId: string,
    @Query('published') published: string,
    @Query('page') page = '1',
    @Query('pageSize') pageSize = '20',
  ) {
    return this.universe.listTypes({
      q,
      groupId: groupId ? +groupId : undefined,
      categoryId: categoryId ? +categoryId : undefined,
      published: published === undefined ? undefined : published === 'true',
      page: +page,
      pageSize: +pageSize,
    });
  }

  @Get('types/suggest')
  suggest(@Query('q') q: string, @Query('limit') limit = '10') {
    return this.universe.suggestTypes(q || '', +limit);
  }

  @Get('types/:id')
  typeDetail(@Param('id') id: number) {
    return this.universe.getType(Number(id));
  }

  @Get('groups')
  groups() {
    return this.universe.listGroups();
  }

  @Get('categories')
  categories() {
    return this.universe.listCategories();
  }

  @Post('types/sync')
  @Roles('admin')
  syncTypes(@Query('force') force: string) {
    return this.universe.syncItemTypes(force === 'true');
  }

  @Post('sync')
  @Roles('admin')
  sync() {
    return this.universe.syncUniverse();
  }

  @Get('map/topology')
  topology() {
    return this.map.topology();
  }

  @Get('map/hierarchy')
  hierarchy() {
    return this.map.hierarchy();
  }

  @Get('map/sovereignty')
  sovereignty() {
    return this.map.sovereignty();
  }

  @Get('map/activity')
  activity() {
    return this.map.activity();
  }

  @Get('map/route')
  route(@Query('origin') origin: number, @Query('destination') destination: number, @Query('flag') flag?: string) {
    return this.map.route(Number(origin), Number(destination), flag || 'shortest');
  }

  @Get('map/tree')
  tree() {
    return this.map.hierarchyTree();
  }

  @Get('map/graph')
  graph(
    @Query('regionId') regionId?: number,
    @Query('constellationId') constellationId?: number,
    @Query('systemIds') systemIds?: string,
  ) {
    const ids = (systemIds || '').split(/[,\s]+/).map(Number).filter((n) => Number.isFinite(n) && n > 0);
    return this.map.graph(
      regionId ? Number(regionId) : undefined,
      constellationId ? Number(constellationId) : undefined,
      ids.length ? ids : undefined,
    );
  }

  @Get('map/plan-route')
  planRoute(
    @Query('origin') origin: number,
    @Query('destination') destination: number,
    @Query('via') via?: string,
    @Query('avoid') avoid?: string,
  ) {
    const viaIds = (via || '').split(/[,\s]+/).map(Number).filter((n) => Number.isFinite(n) && n > 0);
    const avoidIds = (avoid || '').split(/[,\s]+/).map(Number).filter((n) => Number.isFinite(n) && n > 0);
    return this.map.planRoute(Number(origin), Number(destination), viaIds, avoidIds);
  }

  @Get('map/:id')
  detail(@Param('id') id: number) {
    return this.map.detail(Number(id));
  }
}
