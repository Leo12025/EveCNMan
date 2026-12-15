import { ServiceUnavailableException } from '@nestjs/common';
import { EsiService } from '../src/esi/esi.service';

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
