import { db, initDatabase } from '../server/db';
import { backupSqliteDatabase } from '../server/migrations';

initDatabase();
const result = backupSqliteDatabase(db);
console.log(JSON.stringify({ status: 'backup_created', ...result }, null, 2));
