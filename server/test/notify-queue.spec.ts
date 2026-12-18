import { NotifyService } from '../src/notify/notify.service';
import { BadRequestException } from '@nestjs/common';

describe('NotifyService 机器人推送队列', () => {
  function makeCtx() {
    const notes = { save: jest.fn(async (n: any) => n), create: jest.fn((o: any) => o) };
    const configs = {
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn(async (o: any) => o),
      create: jest.fn((o: any) => o),
    };
    const items: any[] = [];
    const updateQb = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const queue = {
      create: jest.fn((o: any) => ({ ...o })),
      save: jest.fn(async (o: any) => {
        o.id = items.length + 1;
        items.push(o);
        return o;
      }),
      find: jest.fn(),
      createQueryBuilder: jest.fn().mockReturnValue(updateQb),
    };
    const service = new NotifyService(notes as any, configs as any, queue as any);
    return { service, notes, configs, queue, items, updateQb };
  }

  it('bot 类型允许留空/备注 URL，其他类型仍拒绝内网地址', async () => {
    const c = makeCtx();

    await c.service.upsertConfig({ name: 'bot', type: 'bot', url: 'aaa', events: '*', enabled: true });
    expect(c.configs.save).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'bot', url: 'aaa' }),
    );

    await c.service.upsertConfig({ name: 'bot2', type: 'bot', url: '', events: '*', enabled: true });
    expect(c.configs.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'bot', url: '' }),
    );

    expect(() =>
      c.service.upsertConfig({ name: 'discord', type: 'discord', url: 'http://127.0.0.1:8787', events: '*', enabled: true }),
    ).toThrow(BadRequestException);
  });

  it('bot 类型配置入队，不发起 HTTP 请求', async () => {
    const c = makeCtx();
    c.configs.find.mockResolvedValue([
      { type: 'bot', name: '机器人', enabled: true, events: 'new-item', url: '' },
    ]);
    const fetchSpy = jest.spyOn(global, 'fetch');
    const note: any = { title: '新物品', body: 'A\nB', status: 'pending', error: null };

    await c.service.dispatchExternal(note, 'new-item', { typeIds: [1, 2] });

    expect(c.queue.save).toHaveBeenCalledTimes(1);
    expect(c.items[0]).toMatchObject({ event: 'new-item', title: '新物品', body: 'A\nB' });
    expect(JSON.parse(c.items[0].meta)).toEqual({ typeIds: [1, 2] });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(note.status).toBe('sent');
    fetchSpy.mockRestore();
  });

  it('pendingPush 按 id 升序返回前端友好结构，meta 解析为对象', async () => {
    const c = makeCtx();
    c.queue.find.mockResolvedValue([
      { id: 7, event: 'new-item', title: 't', body: 'b', meta: '{"k":1}', createdAt: new Date('2026-01-01') },
      { id: 8, event: 'ping', title: 'p', body: 'q', meta: null, createdAt: new Date('2026-01-02') },
    ]);

    const result = await c.service.pendingPush(20);

    expect(c.queue.find).toHaveBeenCalledWith({ where: { status: 'pending' }, order: { id: 'ASC' }, take: 20 });
    expect(result).toEqual([
      expect.objectContaining({ id: 7, event: 'new-item', message: 'b', meta: { k: 1 } }),
      expect.objectContaining({ id: 8, event: 'ping', message: 'q', meta: null }),
    ]);
  });

  it('ackPush 过滤非法 id 并只确认 pending 记录', async () => {
    const c = makeCtx();

    const result = await c.service.ackPush([3, 0, -1, 9]);

    expect(result).toEqual({ ok: true, acked: 1 });
    expect(c.updateQb.where).toHaveBeenCalledWith('id IN (:...ids)', { ids: [3, 9] });
    expect(c.updateQb.andWhere).toHaveBeenCalledWith('status = :status', { status: 'pending' });
  });
});
