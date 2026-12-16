import { Global, Module, OnModuleInit } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { CryptoService } from './crypto.service';
import { EveAccount, setEveAccountCrypto } from './entities/eve-account.entity';
import { EveAccountToken, setEveTokenCrypto } from './entities/eve-account-token.entity';
import { SyncStatusService } from './sync-status.service';

@Global()
@Module({
  imports: [ConfigModule],
  providers: [CryptoService, SyncStatusService],
  exports: [CryptoService, SyncStatusService],
})
export class CommonModule implements OnModuleInit {
  constructor(private readonly crypto: CryptoService) {}
  onModuleInit() {
    setEveAccountCrypto(this.crypto);
    setEveTokenCrypto(this.crypto);
  }
}
