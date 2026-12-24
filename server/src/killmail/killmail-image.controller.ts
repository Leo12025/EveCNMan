import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import axios from 'axios';

const CATEGORY_VARIATIONS: Record<string, string[]> = {
  characters: ['portrait'],
  corporations: ['logo'],
  alliances: ['logo'],
  types: ['icon', 'render'],
};

const SIZES = new Set([32, 64, 128, 256, 512, 1024]);

/**
 * EVE 国服图片代理：优先使用国服图床 images.ceve-market.org（角色头像/军团 Logo 与世服 ID 不同，
 * 不能直接走 images.evetech.net），类型图标与舰船渲染失败时回退至官方 Image Server。
 * 图片为公开静态资源，无需 JWT；仅允许白名单类别与尺寸。
 */
@Controller('images')
@Throttle({ default: { limit: 600, ttl: 60_000 } })
export class KillmailImageController {
  private readonly http = axios.create({ timeout: 8000 });

  @Get(':category/:id/:variation')
  async image(
    @Param('category') category: string,
    @Param('id') id: string,
    @Param('variation') variation: string,
    @Query('size') sizeRaw?: string,
    @Res() res?: Response,
  ) {
    const allowed = CATEGORY_VARIATIONS[category];
    const entityId = Number(id);
    const size = Number(sizeRaw) || (variation === 'render' ? 512 : 64);
    const response = res!;
    if (!allowed?.includes(variation) || !Number.isInteger(entityId) || entityId <= 0 || !SIZES.has(size)) {
      response.status(400).end();
      return;
    }
    const primary = `https://images.ceve-market.org/${category}/${entityId}/${variation}?size=${size}`;
    const candidates = [primary];
    if (category === 'types') {
      candidates.push(`https://images.evetech.net/${category}/${entityId}/${variation}?size=${size}`);
    }
    for (const url of candidates) {
      try {
        const upstream = await this.http.get(url, { responseType: 'arraybuffer' });
        if (upstream.data?.length) {
          response.setHeader('Content-Type', String(upstream.headers['content-type'] || 'image/png'));
          response.setHeader('Cache-Control', 'public, max-age=86400');
          response.send(Buffer.from(upstream.data));
          return;
        }
      } catch {
        // 尝试下一个图床
      }
    }
    response.status(404).end();
  }
}
