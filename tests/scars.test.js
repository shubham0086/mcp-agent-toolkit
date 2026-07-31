import { DatabaseSync } from 'node:sqlite';
import crypto           from 'node:crypto';
import os               from 'node:os';
import path             from 'node:path';
import fs               from 'node:fs';
import { openDb }        from '../src/db.js';
import { handleScars }  from '../src/tools/scars.js';

// Mirrors sigHash() in src/tools/scars.js. A legacy fixture must be seeded with the REAL
// signature hash, not a made-up string, or scar_history looks up a different key entirely
// and the migration appears to have lost the row when it did not.
const sigHashOf = (agent, errorType, context = '') =>
    crypto.createHash('sha256').update(`${agent}::${errorType}::${context.slice(0, 200)}`).digest('hex');

// This package is ESM ("type": "module"), so `require` is not defined in these tests.
const tmpDbPath = (prefix) =>
    path.join(fs.mkdtempSync(path.join(os.tmpdir(), prefix)), 'toolkit.db');

let db;

beforeEach(() => { db = openDb(':memory:'); });
afterEach(() => { db.close(); });

// Builds the EXACT pre-2026-07-31 schema: sig_hash UNIQUE, no superseded_by.
// A fresh-DB test cannot catch a migration bug, because CREATE TABLE IF NOT EXISTS
// is a no-op on an existing table — the failure only appears on real, older data.
function legacyDb(rows = []) {
    const d = new DatabaseSync(':memory:');
    d.exec(`
        CREATE TABLE scars (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            sig_hash   TEXT UNIQUE NOT NULL,
            agent      TEXT NOT NULL,
            error_type TEXT NOT NULL,
            context    TEXT,
            resolution TEXT NOT NULL,
            ts         INTEGER DEFAULT (unixepoch())
        );
    `);
    for (const r of rows) {
        d.prepare('INSERT INTO scars (sig_hash, agent, error_type, context, resolution, ts) VALUES (?,?,?,?,?,?)')
         .run(r.sig_hash, r.agent, r.error_type, r.context ?? '', r.resolution, r.ts ?? 1000);
    }
    return d;
}

test('lookup returns not found for unknown failure', () => {
    const result = handleScars(db, 'scar_lookup', {
        agent: 'coder', error_type: 'JSONDecodeError'
    });
    expect(result.found).toBe(false);
});

test('record and lookup round-trip', () => {
    handleScars(db, 'scar_record', {
        agent: 'coder', error_type: 'JSONDecodeError',
        context: 'parsing audit output',
        resolution: 'Added json_repair() before parse attempt'
    });

    const result = handleScars(db, 'scar_lookup', {
        agent: 'coder', error_type: 'JSONDecodeError',
        context: 'parsing audit output'
    });

    expect(result.found).toBe(true);
    expect(result.resolution).toContain('json_repair');
});

test('different agents produce different hashes', () => {
    handleScars(db, 'scar_record', {
        agent: 'coder',    error_type: 'TimeoutError', resolution: 'Increase timeout'
    });
    handleScars(db, 'scar_record', {
        agent: 'auditor',  error_type: 'TimeoutError', resolution: 'Reduce prompt size'
    });

    const r1 = handleScars(db, 'scar_lookup', { agent: 'coder',   error_type: 'TimeoutError' });
    const r2 = handleScars(db, 'scar_lookup', { agent: 'auditor', error_type: 'TimeoutError' });

    expect(r1.resolution).toContain('Increase timeout');
    expect(r2.resolution).toContain('Reduce prompt size');
});

test('record returns hash', () => {
    const result = handleScars(db, 'scar_record', {
        agent: 'researcher', error_type: 'RateLimitError', resolution: 'Add exponential backoff'
    });
    expect(result.recorded).toBe(true);
    expect(result.hash).toHaveLength(64);
});

// ─── Supersession (2026-07-31) ───────────────────────────────────────────────
// sig_hash used to be UNIQUE with INSERT OR REPLACE, so re-recording a signature
// DESTROYED the prior resolution and there was no way to ask what changed. Two agents
// disagreeing about the same failure meant last-write-wins, silently.

test('a revised resolution does NOT destroy the previous one', () => {
    const sig = { agent: 'coder', error_type: 'TimeoutError', context: 'long prompt' };

    handleScars(db, 'scar_record', { ...sig, resolution: 'Increase the timeout to 120s' });
    const second = handleScars(db, 'scar_record', { ...sig, resolution: 'Shrink the prompt instead' });

    // The new record reports exactly what it displaced — the old behaviour reported nothing.
    expect(second.supersededId).toBeDefined();
    expect(second.previousResolution).toBe('Increase the timeout to 120s');

    // Lookup returns the CURRENT belief.
    const now = handleScars(db, 'scar_lookup', sig);
    expect(now.resolution).toBe('Shrink the prompt instead');
    expect(now.revision).toBe(1);

    // And the old belief is still on disk, which is the entire point.
    const hist = handleScars(db, 'scar_history', sig);
    expect(hist.count).toBe(2);
    expect(hist.history[0].resolution).toBe('Increase the timeout to 120s');
    expect(hist.history[0].superseded_by).toBe(hist.history[1].id);
    expect(hist.history[1].superseded_by).toBe(null);
});

test('re-recording the SAME resolution reinforces, it does not chain', () => {
    const sig = { agent: 'auditor', error_type: 'ParseError' };
    const first  = handleScars(db, 'scar_record', { ...sig, resolution: 'Run jsonrepair first' });
    const second = handleScars(db, 'scar_record', { ...sig, resolution: 'Run jsonrepair first' });

    expect(second.unchanged).toBe(true);
    expect(second.id).toBe(first.id);
    // A settled belief must not look contested.
    expect(handleScars(db, 'scar_lookup', sig).revision).toBe(0);
    expect(handleScars(db, 'scar_history', sig).count).toBe(1);
});

test('exactly one un-superseded row per signature, across many revisions', () => {
    const sig = { agent: 'coder', error_type: 'ImportError' };
    for (const r of ['use require', 'use import', 'check package type', 'use require']) {
        handleScars(db, 'scar_record', { ...sig, resolution: r });
    }
    const hist = handleScars(db, 'scar_history', sig);
    const current = hist.history.filter(h => h.superseded_by === null);
    expect(current).toHaveLength(1);
    expect(current[0].resolution).toBe('use require');
    // 4 writes, but the 1st and 4th differ from their predecessor, so all 4 are real revisions.
    expect(hist.count).toBe(4);
    expect(handleScars(db, 'scar_lookup', sig).resolution).toBe('use require');
});

test('history is empty, not an error, for an unknown signature', () => {
    const hist = handleScars(db, 'scar_history', { agent: 'nobody', error_type: 'NeverSeen' });
    expect(hist.count).toBe(0);
    expect(hist.history).toEqual([]);
});

// ─── Migration of pre-existing databases ─────────────────────────────────────
// This package is published, so real installs carry the OLD schema. CREATE TABLE
// IF NOT EXISTS does nothing to them.

test('THE TRAP: CREATE TABLE IF NOT EXISTS does NOT add the column to an existing table', () => {
    // Pins the reason migrateScars has to exist at all. If this ever starts failing, SQLite
    // changed its semantics and the migration could be simplified.
    const d = legacyDb([{ sig_hash: 'aaa', agent: 'coder', error_type: 'E', resolution: 'r' }]);
    d.exec(`
        CREATE TABLE IF NOT EXISTS scars (
            id INTEGER PRIMARY KEY AUTOINCREMENT, sig_hash TEXT NOT NULL, agent TEXT NOT NULL,
            error_type TEXT NOT NULL, context TEXT, resolution TEXT NOT NULL,
            superseded_by INTEGER REFERENCES scars(id), ts INTEGER DEFAULT (unixepoch())
        );
    `);
    expect(d.prepare('PRAGMA table_info(scars)').all().some(c => c.name === 'superseded_by')).toBe(false);
    d.close();
});

test('MIGRATION: openDb upgrades a legacy file, preserving id, resolution and timestamp', () => {
    // A real temp file, so openDb's own code path (not a hand-copy) does the work.
    const file = tmpDbPath('scars-mig-');

    const seed = new DatabaseSync(file);
    seed.exec(`
        CREATE TABLE scars (
            id INTEGER PRIMARY KEY AUTOINCREMENT, sig_hash TEXT UNIQUE NOT NULL, agent TEXT NOT NULL,
            error_type TEXT NOT NULL, context TEXT, resolution TEXT NOT NULL, ts INTEGER DEFAULT (unixepoch())
        );
    `);
    const legacySig = sigHashOf('coder', 'TimeoutError', 'ctx');
    seed.prepare('INSERT INTO scars (sig_hash,agent,error_type,context,resolution,ts) VALUES (?,?,?,?,?,?)')
        .run(legacySig, 'coder', 'TimeoutError', 'ctx', 'the original belief', 4242);
    seed.close();

    const upgraded = openDb(file);

    const cols = upgraded.prepare('PRAGMA table_info(scars)').all().map(c => c.name);
    expect(cols).toContain('superseded_by');

    const row = upgraded.prepare('SELECT * FROM scars WHERE sig_hash=?').get(legacySig);
    expect(row.resolution).toBe('the original belief');
    expect(row.ts).toBe(4242);              // history must not be rewritten by the migration
    expect(row.superseded_by).toBe(null);   // legacy rows are current beliefs

    // The UNIQUE constraint is gone: a second row for the same signature must now be insertable,
    // which is the whole point and would throw on the un-migrated schema.
    handleScars(upgraded, 'scar_record', {
        agent: 'coder', error_type: 'TimeoutError', context: 'ctx', resolution: 'a revised belief',
    });
    const hist = handleScars(upgraded, 'scar_history', {
        agent: 'coder', error_type: 'TimeoutError', context: 'ctx',
    });
    expect(hist.count).toBe(2);

    upgraded.close();
});

test('MIGRATION is idempotent — running openDb twice changes nothing', () => {
    const file = tmpDbPath('scars-idem-');

    const a = openDb(file);
    handleScars(a, 'scar_record', { agent: 'coder', error_type: 'E', resolution: 'r1' });
    a.close();

    const b = openDb(file);
    expect(b.prepare('SELECT count(*) AS n FROM scars').get().n).toBe(1);
    expect(handleScars(b, 'scar_lookup', { agent: 'coder', error_type: 'E' }).resolution).toBe('r1');
    b.close();
});
