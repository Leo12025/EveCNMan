import 'dotenv/config';
import { join } from 'path';
import { DataSource } from 'typeorm';
import entities from '../common/entities';

/** TypeORM CLI 专用 DataSource；应用运行时的配置见 app.module.ts */
const dataSource = new DataSource({
  type: 'better-sqlite3',
  database: process.env.DB_PATH || 'eveman.db',
  entities,
  migrations: [join(__dirname, 'migrations/*{.ts,.js}')],
  synchronize: false,
  logging: false,
});

export default dataSource;
