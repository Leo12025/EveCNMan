import { ServiceUnavailableException } from '@nestjs/common';
import { EsiService } from '../src/esi/esi.service';

function makeService() {
  const service = new EsiService();
  const http = { get: jest.fn(), post: jest.fn() };
  (service as any).http = http;
  // 测试内关闭间隔节流，避免无谓等待；退避用短基数加速
  (service as any).minIntervalMs = 0;
  (service as any).limitBackoffBaseMs = 10;
  (service as any).limitBackoffCapMs = 40;
  return { service, http };
}

const limitError = (status: number, headers: Record<string, any> = {}) => ({
  response: { status, headers },
});

describe('EsiService 限流退避与节流', () => {
  beforeEach(() => {
    // 全局冷却是实例字段，每个用例新建实例天然隔离
    jest.useRealTimers();
  });

  it('数据请求遇 420 退避后重试成功，随后返回数据', async () => {
    const { service, http } = makeService();
    http.get
      .mockRejectedValueOnce(limitError(420))
      .mockResolvedValueOnce({ data: { ok: true }, headers: {} });

    await expect(service.get<any>('/status/')).resolves.toEqual({ ok: true });
    expect(http.get).toHaveBeenCalledTimes(2);
  });

  it('420 持续失败时重试耗尽后抛 503', async () => {
    const { service, http } = makeService();
    http.get.mockRejectedValue(limitError(420));

    await expect(service.get<any>('/status/')).rejects.toBeInstanceOf(ServiceUnavailableException);
    // 默认 limitMaxAttempts=3 次尝试（含首次），不会无限重试
    expect(http.get).toHaveBeenCalledTimes(3);
  });

  it('Retry-After 秒数用于退避，重试耗尽后仍抛 503', async () => {
    const { service, http } = makeService();
    http.get.mockRejectedValue(limitError(429, { 'retry-after': '1' }));

    await expect(service.get<any>('/status/')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(http.get).toHaveBeenCalledTimes(3);
  });

  it('状态探测遇 420 快速失败：只请求一次并映射 503', async () => {
    const { service, http } = makeService();
    http.get.mockRejectedValue(limitError(420));

    await expect(service.getStatus()).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(http.get).toHaveBeenCalledTimes(1);
  });

  it('写操作遇 429 映射 503 且不重试', async () => {
    const { service, http } = makeService();
    http.post.mockRejectedValue(limitError(429));

    await expect(service.post('/universe/names/', [1])).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(http.post).toHaveBeenCalledTimes(1);
  });

  it('全局冷却让后续请求在封禁窗口内等待后再发出', async () => {
    const { service, http } = makeService();
    // 手动设置一个尚未结束的全局冷却
    (service as any).cooldownUntil = Date.now() + 200;
    const delaySpy = jest.spyOn(global, 'setTimeout');

    http.get.mockResolvedValueOnce({ data: 'later', headers: {} });
    await service.get<any>('/other/');

    // 请求确实被推迟（setTimeout 收到 >0 的等待时长）
    const waited = delaySpy.mock.calls.some((call) => Number(call[1]) > 0);
    expect(waited).toBe(true);
    expect(http.get).toHaveBeenCalledTimes(1);
    delaySpy.mockRestore();
  });
});
