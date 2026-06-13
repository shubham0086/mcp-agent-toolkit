import { openDb }        from '../src/db.js';
import { handleScars }  from '../src/tools/scars.js';

let db;

beforeEach(() => { db = openDb(':memory:'); });
afterEach(() => { db.close(); });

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
