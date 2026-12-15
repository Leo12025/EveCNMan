import { AfterLoad, BeforeInsert, BeforeUpdate, Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, Unique, UpdateDateColumn } from 'typeorm';
import { CryptoService } from '../crypto.service';

let cryptoRef: CryptoService | null = null;

/** 由 CommonModule 注入，供 token 实体透明加解密 */
export function setEveTokenCrypto(svc: CryptoService | null) {
  cryptoRef = svc;
}

/** ESI 授权类型：personal=个人 token，corp=军团 token */
export type EveTokenKind = 'personal' | 'corp';

/**
 * 一个角色可同时持有个人授权与军团授权两条独立 token。
 * scope 勾选结果决定写入哪一类；两类 token 独立刷新、独立过期。
 */
@Entity('eve_account_tokens')
@Unique(['accountId', 'kind'])
export class EveAccountToken {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ type: 'int' })
  accountId: number;

  @Column({ type: 'varchar', default: 'personal' })
  kind: EveTokenKind;

  @Column({ type: 'text', nullable: true })
  scopes: string | null;

  @Column({ type: 'text', nullable: true })
  accessToken: string | null;

  @Column({ type: 'text', nullable: true })
  refreshToken: string | null;

  @Column({ nullable: true })
  tokenExpiresAt: Date | null;

  @Column({ type: 'varchar', default: 'active' })
  status: 'active' | 'revoked';

  @Column({ default: false })
  tokenEncrypted: boolean;

  @BeforeInsert()
  @BeforeUpdate()
  encryptTokens() {
    if (!cryptoRef) return;
    if (this.accessToken && !(this as any).__accessEncrypted) {
      this.accessToken = cryptoRef.encrypt(this.accessToken);
      (this as any).__accessEncrypted = true;
    }
    if (this.refreshToken && !(this as any).__refreshEncrypted) {
      this.refreshToken = cryptoRef.encrypt(this.refreshToken);
      (this as any).__refreshEncrypted = true;
    }
    if (this.accessToken || this.refreshToken) this.tokenEncrypted = true;
  }

  @AfterLoad()
  decryptTokens() {
    if (!cryptoRef || !this.tokenEncrypted) return;
    if (this.accessToken) this.accessToken = cryptoRef.decrypt(this.accessToken);
    if (this.refreshToken) this.refreshToken = cryptoRef.decrypt(this.refreshToken);
  }

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
