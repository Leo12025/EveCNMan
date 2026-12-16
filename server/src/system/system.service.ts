import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { gzipSync, gunzipSync } from 'zlib';
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'fs/promises';
import { basename, dirname, join, resolve } from 'path';
import { EveAccount } from '../common/entities/eve-account.entity';
import { SyncStatusService } from '../common/sync-status.service';

const BACKUP_NAME_RE = /^eveman-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.db\.gz$/;
const MAX_COMPRESSED_BYTES = 512 * 1024 * 1024;
const SQLITE_HEADER = 'SQLite format 3\0';

@Injectable()
export class SystemService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SystemService.name);
  private backupTimer: NodeJS.Timeout | null = null;
  constructor(
    @InjectRepository(EveAccount) private readonly accounts: Repository<EveAccount>,
    private readonly config: ConfigService,
    @Optional() private readonly statusStore?: SyncStatusService,
  ) {}

  /** 模块启动后开启每日自动备份（可经 BACKUP_ENABLED 关闭，默认开启） */
  onModuleInit() {
    const enabled = this.config.get<string>('BACKUP_ENABLED', 'true') !== 'false';
    if (!enabled) return;
    const intervalMs = 24 * 3600 * 1000;
    this.backupTimer = setInterval(() => {
      this.backupWithRetention().catch((e) => this.logger.warn(`自动备份失败: ${e.message}`));
    }, intervalMs);
  }

  onModuleDestroy() {
    if (this.backupTimer) clearInterval(this.backupTimer);
  }

  private backupDir(): string {
    return resolve(process.cwd(), this.config.get<string>('BACKUP_DIR', 'backups'));
  }

  private dbPath(): string {
    return resolve(process.cwd(), this.config.get<string>('DB_PATH', 'eveman.db'));
  }

  /** 只允许本系统生成的 eveman-<时间戳>.db.gz，且必须位于备份目录内 */
  private resolveBackup(name: string): { name: string; path: string } {
    if (!BACKUP_NAME_RE.test(name) || basename(name) !== name) {
      throw new BadRequestException('备份文件名无效');
    }
    const dir = this.backupDir();
    const filePath = resolve(dir, name);
    if (dirname(filePath) !== dir) throw new BadRequestException('备份文件名无效');
    return { name, path: filePath };
  }

  /** 数据备份：将数据库文件 gzip 复制到 backup 目录 */
  async backup(source: 'manual' | 'schedule' = 'manual') {
    const dir = this.backupDir();
    await mkdir(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const name = `eveman-${stamp}.db.gz`;
    const packed = gzipSync(await readFile(this.dbPath()));
    await writeFile(join(dir, name), packed);
    this.statusStore?.record('backup', {
      durationMs: 0,
      status: 'success',
      source,
      scale: { sizeKB: Math.round(packed.length / 1024) },
      scaleText: `文件 ${name} / ${(packed.length / 1024).toFixed(1)} KB`,
    });
    return { ok: true, file: name, size: packed.length };
  }

  /** 定时自动备份：保留最近 retain 份，超出自动清理 */
  async backupWithRetention(retain = 14) {
    const created = await this.backup('schedule');
    const dir = this.backupDir();
    let files: string[] = [];
    try {
      files = (await readdir(dir)).filter((f) => BACKUP_NAME_RE.test(f));
    } catch {
      return created;
    }
    const stats = await Promise.all(
      files.map(async (name) => ({ name, mtime: (await stat(join(dir, name))).mtime.getTime() })),
    );
    stats.sort((a, b) => b.mtime - a.mtime);
    const toDelete = stats.slice(Math.max(1, retain));
    for (const f of toDelete) {
      try {
        await unlink(join(dir, f.name));
      } catch {}
    }
    this.logger.log(`自动备份完成，保留 ${stats.length - toDelete.length} 份（清理 ${toDelete.length} 份）`);
    return created;
  }

  /** 一次性：将历史明文 token 加密（升级旧库） */
  async encryptLegacyTokens() {
    const rows = await this.accounts.find();
    let migrated = 0;
    for (const a of rows) {
      if (!a.tokenEncrypted && (a.accessToken || a.refreshToken)) {
        // 重新 save 触发 BeforeInsert/Update 钩子加密
        await this.accounts.save(a);
        migrated++;
      }
    }
    return { ok: true, migrated };
  }

  async listBackups() {
    const dir = this.backupDir();
    try {
      const files = await readdir(dir);
      const stats = await Promise.all(
        files
          .filter((f) => BACKUP_NAME_RE.test(f))
          .map(async (name) => {
            const s = await stat(join(dir, name));
            return { name, size: s.size, createdAt: s.mtime };
          }),
      );
      return stats.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    } catch {
      return [];
    }
  }

  /** 获取可下载的备份文件元信息（已校验文件名与路径） */
  async getBackupFile(name: string) {
    const file = this.resolveBackup(name);
    const s = await stat(file.path).catch(() => {
      throw new NotFoundException('备份文件不存在');
    });
    return { ...file, size: s.size, createdAt: s.mtime };
  }

  /**
   * 从既有备份恢复数据库：先为当前库做安全备份，再校验 gzip/SQLite 头后原子替换。
   * 替换完成后需重启后端，让所有 TypeORM 连接指向新文件。
   */
  async restoreBackup(name: string) {
    const file = this.resolveBackup(name);
    await this.backup();
    const compressed = await readFile(file.path);
    if (compressed.length > MAX_COMPRESSED_BYTES) {
      throw new BadRequestException('备份文件过大，拒绝恢复');
    }
    let restored: Buffer;
    try {
      restored = gunzipSync(compressed);
    } catch {
      throw new BadRequestException('备份文件不是有效的 gzip 文件');
    }
    if (restored.subarray(0, SQLITE_HEADER.length).toString('latin1') !== SQLITE_HEADER) {
      throw new BadRequestException('备份内容不是有效的 SQLite 数据库');
    }

    const dbPath = this.dbPath();
    await mkdir(dirname(dbPath), { recursive: true });
    const tempPath = join(dirname(dbPath), `${basename(dbPath)}.restore-${Date.now()}.tmp`);
    await writeFile(tempPath, restored);
    try {
      await rename(tempPath, dbPath);
    } catch (e) {
      await unlink(tempPath).catch(() => {});
      throw e;
    }
    return { ok: true, file: file.name, size: restored.length, restartRequired: true };
  }
}
