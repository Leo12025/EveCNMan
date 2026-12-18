import { NewsService } from '../src/news/news.service';

const HTML = `
<html><body><div class="tab">公告</div>
<ul class="list">
  <li>
    <a title="安塞波跳跃桥接调整实装公告" href="https://evepc.163.com/news/20261217/38679_1323160.html">
      <span class="kindname" data-name="最新"><i></i></span>
      <span class="time">12-17</span>
      <span class="title">安塞波跳跃桥接调整实装公告</span>
      <span class="comment">例行维护后实装。</span>
    </a>
  </li>
  <li>
    <a title="新伊甸商城更新公告" href="https://evepc.163.com/news/20261120/38679_1320236.html">
      <span class="kindname" data-name="公告"></span>
      <span class="time">11-24</span>
      <span class="title">新伊甸商城更新公告</span>
      <span class="comment">商城上架新活动。</span>
    </a>
  </li>
</ul></body></html>`;

describe('NewsService 国服官网公告', () => {
  function makeCtx() {
    const items: any[] = [];
    const records = {
      find: jest.fn().mockImplementation(async () => items.map((i) => ({ externalId: i.externalId }))),
      count: jest.fn().mockImplementation(async () => items.length),
      findAndCount: jest.fn().mockResolvedValue([[], 0]),
      create: jest.fn((o: any) => ({ ...o })),
      save: jest.fn(async (o: any) => { items.push(o); return o; }),
    };
    const notify = { push: jest.fn().mockResolvedValue(undefined) };
    const statusStore = { record: jest.fn() };
    const service = new NewsService(records as any, notify as any, statusStore as any);
    return { service, records, notify, items };
  }

  it('从静态 HTML 列表解析标题、链接、日期与分类', () => {
    const { service } = makeCtx();
    const parsed = service.parse(HTML);

    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({
      externalId: '20261217_38679_1323160',
      title: '安塞波跳跃桥接调整实装公告',
      kind: '最新',
      summary: '例行维护后实装。',
    });
    expect(parsed[0].occurredAt).toBeInstanceOf(Date);
    expect(parsed[0].url).toBe('https://evepc.163.com/news/20261217/38679_1323160.html');
  });

  it('启动时公告库为空则立即补同步，已有数据则跳过', async () => {
    const c = makeCtx();
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true, status: 200, text: async () => HTML,
    } as any);

    await c.service.onModuleInit();
    expect(c.records.count).toHaveBeenCalledWith({ where: { domain: 'netease-news' } });
    expect(c.items).toHaveLength(2);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    fetchSpy.mockClear();
    await c.service.onModuleInit();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('首次同步全部入库但不推送', async () => {
    const c = makeCtx();
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true, status: 200, text: async () => HTML,
    } as any);

    const result = await c.service.sync();

    expect(result.added).toBe(2);
    expect(result.isFirstSync).toBe(true);
    expect(c.notify.push).not.toHaveBeenCalled();
    expect(c.items).toHaveLength(2);
    fetchSpy.mockRestore();
  });

  it('后续同步只入库新公告并推送', async () => {
    const c = makeCtx();
    // 模拟已存在第一条
    c.items.push({ externalId: '20261217_38679_1323160' });
    const newer = HTML.replace(
      '<ul class="list">',
      `<ul class="list"><li><a title="GM周来临" href="https://evepc.163.com/news/20261218/38679_1399999.html"><span class="time">12-18</span><span class="title">GM周来临</span><span class="comment">活动</span></a></li>`,
    );
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true, status: 200, text: async () => newer,
    } as any);

    const result = await c.service.sync();

    expect(result.added).toBe(2); // 新的 GM 公告 + 原第二条
    expect(c.notify.push).toHaveBeenCalledTimes(1);
    expect(c.notify.push.mock.calls[0][0].event).toBe('news');
    expect(c.notify.push.mock.calls[0][0].meta.count).toBe(2);
    fetchSpy.mockRestore();
  });
});
