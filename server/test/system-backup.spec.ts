import { mkdir, mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { gzipSync } from 'zlib';
import { SystemService } from '../src/system/system.service';

const SQLITE_HEADER = 'SQLite format 3\0';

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
    service = new SystemService({} as any, config as any);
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
