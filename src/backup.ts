import { createBackup } from './db/backup';
import { db } from './db/db';
import { skillMapSeed } from './seed';

/** The app's one backup client. App starts it once the database is ready. */
export const backup = createBackup(db, skillMapSeed);
