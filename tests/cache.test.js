import { openDb }       from '../src/db.js';
import { handleCache }  from '../src/tools/cache.js';

let db;

beforeEach(() => { db = openDb(':memory:'); });
afterEach(() => { db.close(); });

const MESSAGES = [{ role: 'user', content: 'What is the capital of France?' }];
const MODEL    = 'claude-opus-4-8-20260528';
const RESPONSE = { content: [{ type: 'text', text: 'Paris.' }] };

test('cache miss returns hit: false', () => {
    const result = handleCache(db, 'cache_get', { messages: MESSAGES, model: MODEL });
    expect(result.hit).toBe(false);
});

test('set then get returns cached response', () => {
    handleCache(db, 'cache_set', { messages: MESSAGES, model: MODEL, response: RESPONSE, provider: 'anthropic' });
    const result = handleCache(db, 'cache_get', { messages: MESSAGES, model: MODEL });

    expect(result.hit).toBe(true);
    expect(result.response).toMatchObject(RESPONSE);
});

test('different model produces cache miss', () => {
    handleCache(db, 'cache_set', { messages: MESSAGES, model: 'gpt-5.4', response: RESPONSE });
    const result = handleCache(db, 'cache_get', { messages: MESSAGES, model: MODEL });
    expect(result.hit).toBe(false);
});

test('set returns hash of correct length', () => {
    const result = handleCache(db, 'cache_set', {
        messages: MESSAGES, model: MODEL, response: RESPONSE
    });
    expect(result.stored).toBe(true);
    expect(result.hash).toHaveLength(64);
});
