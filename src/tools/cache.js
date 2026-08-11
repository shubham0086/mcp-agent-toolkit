import crypto from 'crypto';

export const cacheTools = [
    {
        name: "cache_get",
        description:
            "Check if an identical LLM request was already executed and cached. Returns the cached " +
            "response or {hit:false}. 'Identical' means the messages array AND model string match " +
            "exactly (SHA-256 hash of their JSON serialization). Use this before making an LLM call " +
            "to skip re-paying for a request you've already made. Example: " +
            "cache_get({messages:[{role:'user',content:'summarize this'}], model:'claude-3-5-sonnet'}). " +
            "Edge case: if the messages array differs by even whitespace, it is a cache miss. " +
            "Does not check provider, so a response cached from one provider is returned for the " +
            "same messages+model regardless of which provider originally produced it.",
        inputSchema: {
            type: "object",
            properties: {
                messages: { type: "array",  description: "The messages array that will be sent to the LLM (must match exactly what was cached)." },
                model:    { type: "string", description: "The model identifier (must match exactly what was cached)." },
            },
            required: ["messages", "model"],
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    {
        name: "cache_set",
        description:
            "Store an LLM response in the cache so future identical requests return instantly " +
            "without re-calling the provider. Call this after receiving a response to avoid " +
            "re-paying for identical future requests. The cache key is a SHA-256 hash of the " +
            "messages array + model, so only exact message+model matches will hit. The provider " +
            "field is stored for audit but does not affect the cache key. Use cache_get to check " +
            "before calling the LLM, then cache_set after a successful response.",
        inputSchema: {
            type: "object",
            properties: {
                messages:  { type: "array", description: "The messages array that was sent to the LLM." },
                model:     { type: "string", description: "The model identifier that was used." },
                response:  { type: "object", description: "The full LLM response object to cache." },
                provider:  { type: "string", description: "Provider name (anthropic, openai, etc.). Stored for audit; does not affect the cache key." },
            },
            required: ["messages", "model", "response"],
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
];

function promptHash(messages, model) {
    return crypto.createHash('sha256')
        .update(JSON.stringify({ messages, model }))
        .digest('hex');
}

export function handleCache(db, toolName, args) {
    switch (toolName) {
        case "cache_get": {
            const hash = promptHash(args.messages, args.model);
            const row  = db.prepare("SELECT response FROM llm_cache WHERE hash=?").get(hash);
            return row ? { hit: true, response: JSON.parse(row.response) } : { hit: false };
        }
        case "cache_set": {
            const hash = promptHash(args.messages, args.model);
            db.prepare(
                "INSERT OR REPLACE INTO llm_cache (hash, response, provider) VALUES (?, ?, ?)"
            ).run(hash, JSON.stringify(args.response), args.provider || 'unknown');
            return { stored: true, hash };
        }
        default:
            throw new Error(`Unknown cache tool: ${toolName}`);
    }
}
