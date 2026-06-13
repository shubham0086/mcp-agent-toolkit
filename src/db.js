import { DatabaseSync } from 'node:sqlite';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

export function openDb(dbPath = join(__dirname, '..', 'data', 'toolkit.db')) {
    const db = new DatabaseSync(dbPath);
    db.exec(`
        CREATE TABLE IF NOT EXISTS artifacts (
            id        INTEGER PRIMARY KEY AUTOINCREMENT,
            run_id    TEXT NOT NULL,
            agent     TEXT NOT NULL,
            key       TEXT NOT NULL,
            value     TEXT NOT NULL,
            ts        INTEGER DEFAULT (unixepoch())
        );
        CREATE TABLE IF NOT EXISTS scars (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            sig_hash   TEXT UNIQUE NOT NULL,
            agent      TEXT NOT NULL,
            error_type TEXT NOT NULL,
            context    TEXT,
            resolution TEXT NOT NULL,
            ts         INTEGER DEFAULT (unixepoch())
        );
        CREATE TABLE IF NOT EXISTS llm_cache (
            hash       TEXT PRIMARY KEY,
            response   TEXT NOT NULL,
            provider   TEXT,
            ts         INTEGER DEFAULT (unixepoch())
        );
    `);
    return db;
}
