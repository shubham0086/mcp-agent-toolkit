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
        -- sig_hash is deliberately NOT UNIQUE (changed 2026-07-31).
        --
        -- It used to be UNIQUE, and scar_record used INSERT OR REPLACE against it, so
        -- re-recording a failure signature DESTROYED the previous resolution with no history.
        -- Two agents reporting different fixes for the same signature meant last-write-wins,
        -- silently. A memory you cannot audit is worse than no memory: it is confidently wrong.
        --
        -- Now the table is append-only and beliefs form a chain. superseded_by points at the
        -- row that replaced this one; the current belief for a signature is the row with
        -- superseded_by IS NULL, and every prior belief stays queryable.
        CREATE TABLE IF NOT EXISTS scars (
            id            INTEGER PRIMARY KEY AUTOINCREMENT,
            sig_hash      TEXT NOT NULL,
            agent         TEXT NOT NULL,
            error_type    TEXT NOT NULL,
            context       TEXT,
            resolution    TEXT NOT NULL,
            superseded_by INTEGER REFERENCES scars(id),
            ts            INTEGER DEFAULT (unixepoch())
        );
        CREATE TABLE IF NOT EXISTS llm_cache (
            hash       TEXT PRIMARY KEY,
            response   TEXT NOT NULL,
            provider   TEXT,
            ts         INTEGER DEFAULT (unixepoch())
        );
    `);
    migrateScars(db);
    // AFTER the migration, never before: this is a PARTIAL index on superseded_by, and on a
    // legacy table that column does not exist yet, so creating it in the block above throws
    // "no such column" and the database cannot be opened at all. Found by the migration test.
    db.exec('CREATE INDEX IF NOT EXISTS scars_current ON scars(sig_hash) WHERE superseded_by IS NULL;');
    return db;
}

/**
 * Migrate a pre-2026-07-31 `scars` table in place.
 *
 * This exists because `CREATE TABLE IF NOT EXISTS` above is a NO-OP on a database that already
 * has the table. Every install created before this change still has `sig_hash TEXT UNIQUE` and
 * no `superseded_by` column, so without this the new code fails two ways on real data: the
 * plain INSERT throws on a duplicate signature (the constraint the old code relied on
 * INSERT OR REPLACE to satisfy), and every query naming `superseded_by` errors on a missing
 * column. This is a published package — "it works on a fresh DB" is not good enough.
 *
 * SQLite cannot DROP a UNIQUE constraint via ALTER TABLE, so the table is rebuilt:
 * create, copy, drop, rename — inside a transaction, so a failure leaves the original intact.
 * Idempotent: on an already-migrated or brand-new DB the column is present and this returns
 * immediately.
 */
function migrateScars(db) {
    const cols = db.prepare('PRAGMA table_info(scars)').all();
    if (cols.some(c => c.name === 'superseded_by')) return; // already current

    db.exec('BEGIN');
    try {
        db.exec(`
            CREATE TABLE scars_new (
                id            INTEGER PRIMARY KEY AUTOINCREMENT,
                sig_hash      TEXT NOT NULL,
                agent         TEXT NOT NULL,
                error_type    TEXT NOT NULL,
                context       TEXT,
                resolution    TEXT NOT NULL,
                superseded_by INTEGER REFERENCES scars_new(id),
                ts            INTEGER DEFAULT (unixepoch())
            );
            INSERT INTO scars_new (id, sig_hash, agent, error_type, context, resolution, ts)
                SELECT id, sig_hash, agent, error_type, context, resolution, ts FROM scars;
            DROP TABLE scars;
            ALTER TABLE scars_new RENAME TO scars;
            CREATE INDEX IF NOT EXISTS scars_current ON scars(sig_hash) WHERE superseded_by IS NULL;
        `);
        db.exec('COMMIT');
    } catch (e) {
        db.exec('ROLLBACK');
        throw e;
    }
}
