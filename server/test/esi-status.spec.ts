import { ServiceUnavailableException } from '@nestjs/common';
import { EsiService } from '../src/esi/esi.service';
import { EsiSyncService } from '../src/esi/esi.sync.service';

function makeService() {
  const service = new EsiService();
  const http = { get: jest.fn() };
  (service as any).http = http;
  return { service, http };
}

describe('EsiService 服务器状态', () => {
  it('上游 420 错误频率限制映射为 503，且不重复请求', async () => {
    const { service, http } = makeService();
    http.get.mockRejectedValue({ response: { status: 420, data: { error: 'error limit' } } });

    await expect(service.getStatus()).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(http.get).toHaveBeenCalledTimes(1);
  });

  it('60 秒内重复读取服务器状态命中缓存', async () => {
    const { service, http } = makeService();
    const payload = { players: 2867, server_version: '3795007' };
    http.get.mockResolvedValue({ data: payload, headers: {} });

    await expect(service.getStatus()).resolves.toEqual(payload);
    await expect(service.getStatus()).resolves.toEqual(payload);
    expect(http.get).toHaveBeenCalledTimes(1);
  });
});

describe('EsiSyncService 同步日志筛选', () => {
  function makeSyncService() {
    const service = Object.create(EsiSyncService.prototype);
    const find = jest.fn().mockResolvedValue([{ id: 1 }]);
    (service as any).logs = { find };
    return { service, find };
  }

  it('按状态、来源和消息筛选，且最多返回 200 条', async () => {
    const { service, find } = makeSyncService();

    await expect(service.recentLogs({
      limit: 999,
      status: 'failed',
      source: 'corporation',
      q: '同步失败',
    })).resolves.toEqual([{ id: 1 }]);

    expect(find).toHaveBeenCalledTimes(1);
    const options = find.mock.calls[0][0];
    expect(options.take).toBe(200);
    expect(options.where.status).toBe('failed');
    expect(options.where.source).toBe('corporation');
    expect(options.where.message).toBeDefined();
  });

  it('非法状态被忽略，默认返回 20 条', async () => {
    const { service, find } = makeSyncService();

    await service.recentLogs({ status: 'bogus' });

    const options = find.mock.calls[0][0];
    expect(options.take).toBe(20);
    expect(options.where.status).toBeUndefined();
  });
});
