import { mkdir, mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { gzipSync } from 'zlib';
import { SystemService } from '../src/system/system.service';

const SQLITE_HEADER = 'SQLite format 3\0';

/** 备份恢复用例不触碰清理仓库，用统一的空仓库占位 */
const idleRepo = {} as any;

describe('SystemService 备份恢复', () => {
  let dir: string;
  let dbPath: string;
  let service: SystemService;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'eveman-backup-'));
    dbPath = join(dir, 'eveman.db');
    await writeFile(dbPath, SQLITE_HEADER + 'original-data');
    const config = {
      get: (key: string, fallback?: string) => {
        if (key === 'BACKUP_DIR') return join(dir, 'backups');
        if (key === 'DB_PATH') return dbPath;
        return fallback;
      },
    };
    service = new SystemService(
      idleRepo, idleRepo, idleRepo, idleRepo, idleRepo,
      idleRepo, idleRepo, idleRepo, idleRepo,
      config as any,
    );
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('创建、列出并校验备份文件名', async () => {
    const created = await service.backup();
    expect(created.file).toMatch(/^eveman-.*\.db\.gz$/);
    const backups = await service.listBackups();
    expect(backups).toHaveLength(1);
    expect(backups[0].name).toBe(created.file);

    await expect(service.getBackupFile('../outside.db.gz')).rejects.toThrow(/备份文件名无效/);
    await expect(service.restoreBackup('../../etc/passwd')).rejects.toThrow(/备份文件名无效/);
  });

  it('从有效备份恢复数据库', async () => {
    const created = await service.backup();
    await writeFile(dbPath, 'corrupted');
    const result = await service.restoreBackup(created.file);
    expect(result).toMatchObject({ ok: true, file: created.file, restartRequired: true });
    expect((await readFile(dbPath)).toString('latin1').startsWith(SQLITE_HEADER)).toBe(true);
  });

  it('拒绝不是 SQLite 数据库的 gzip 内容', async () => {
    const name = 'eveman-2026-01-01T00-00-00-000Z.db.gz';
    await mkdir(join(dir, 'backups'), { recursive: true });
    await writeFile(join(dir, 'backups', name), gzipSync(Buffer.from('not a database')));
    await expect(service.restoreBackup(name)).rejects.toThrow(/不是有效的 SQLite/);
  });
});

describe('SystemService 过期数据清理', () => {
  function makeRepo(affected: number) {
    const qb = {
      delete: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ affected }),
    };
    return {
      delete: jest.fn().mockResolvedValue({ affected }),
      createQueryBuilder: jest.fn().mockReturnValue(qb),
      qb,
    };
  }

  it('按保留天数清理各表，站内信仅删已读、告警仅删已处理，并写入同步状态', async () => {
    // 9 个仓库：accounts + 8 张清理表；accounts 不会被清理触碰
    const repos = Array.from({ length: 9 }, () => makeRepo(3));
    const config = { get: (_k: string, fallback?: string) => fallback };
    const statusStore = { record: jest.fn() };
    const service = new SystemService(
      repos[0] as any, repos[1] as any, repos[2] as any, repos[3] as any, repos[4] as any,
      repos[5] as any, repos[6] as any, repos[7] as any, repos[8] as any,
      config as any,
      statusStore as any,
    );

    const result = await service.cleanup();

    // 5 张普通表 + 3 张条件表各删 3 行 = 8*3
    expect(result.total).toBe(24);
    expect(result.ok).toBe(true);
    // 条件清理：已读 / 已处理 / 非 pending 过滤条件生效
    expect(repos[4].qb.andWhere).toHaveBeenCalledWith('read = :read', { read: true });
    expect(repos[5].qb.andWhere).toHaveBeenCalledWith('status != :status', { status: 'pending' });
    expect(repos[7].qb.andWhere).toHaveBeenCalledWith('resolved = :resolved', { resolved: true });
    expect(statusStore.record).toHaveBeenCalledWith(
      'cleanup',
      expect.objectContaining({ status: 'success', source: 'manual' }),
    );
  });

  it('DB_CLEANUP_ENABLED=false 时定时任务跳过清理', async () => {
    const repo = makeRepo(0);
    const config = { get: (k: string, fallback?: string) => (k === 'DB_CLEANUP_ENABLED' ? 'false' : fallback) };
    const service = new SystemService(
      repo as any, repo as any, repo as any, repo as any, repo as any,
      repo as any, repo as any, repo as any, repo as any,
      config as any,
    );

    await service.scheduledCleanup();

    expect(repo.delete).not.toHaveBeenCalled();
  });
});
