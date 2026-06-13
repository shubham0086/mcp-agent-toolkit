import { openDb }                         from '../src/db.js';
import { handleBlackboard }              from '../src/tools/blackboard.js';

let db;

beforeEach(() => {
    db = openDb(':memory:');
});

afterEach(() => {
    db.close();
});

test('write and read an artifact', () => {
    handleBlackboard(db, 'blackboard_write', {
        run_id: 'run1', agent: 'researcher', key: 'brief',
        value: { summary: 'Claude 4 is the flagship model.' }
    });

    const result = handleBlackboard(db, 'blackboard_read', {
        run_id: 'run1', agent: 'researcher', key: 'brief'
    });

    expect(result).toMatchObject({ summary: 'Claude 4 is the flagship model.' });
});

test('read returns null for missing key', () => {
    const result = handleBlackboard(db, 'blackboard_read', {
        run_id: 'run1', agent: 'researcher', key: 'nonexistent'
    });
    expect(result).toBeNull();
});

test('write returns latest value on multiple writes', () => {
    handleBlackboard(db, 'blackboard_write', { run_id: 'r', agent: 'a', key: 'k', value: { v: 1 } });
    handleBlackboard(db, 'blackboard_write', { run_id: 'r', agent: 'a', key: 'k', value: { v: 2 } });

    const result = handleBlackboard(db, 'blackboard_read', { run_id: 'r', agent: 'a', key: 'k' });
    expect(result.v).toBe(2);
});

test('list returns distinct keys for an agent', () => {
    handleBlackboard(db, 'blackboard_write', { run_id: 'r', agent: 'coder', key: 'code', value: {} });
    handleBlackboard(db, 'blackboard_write', { run_id: 'r', agent: 'coder', key: 'tests', value: {} });

    const keys = handleBlackboard(db, 'blackboard_list', { run_id: 'r', agent: 'coder' });
    expect(keys.sort()).toEqual(['code', 'tests']);
});

test('run isolation — different run_id returns null', () => {
    handleBlackboard(db, 'blackboard_write', { run_id: 'run-A', agent: 'a', key: 'k', value: { x: 1 } });

    const result = handleBlackboard(db, 'blackboard_read', { run_id: 'run-B', agent: 'a', key: 'k' });
    expect(result).toBeNull();
});
