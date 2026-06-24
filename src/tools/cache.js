import crypto from 'crypto';

export const cacheTools = [
    {
        name: "cache_get",
        description: "Check if an identical LLM request was already executed and cached. Returns the cached response or null.",
        inputSchema: {
            type: "object",
            properties: {
                messages: { type: "array",  description: "The messages array that will be sent to the LLM." },
                model:    { type: "string", description: "The model identifier." },
            },
            required: ["messages", "model"],
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    {
        name: "cache_set",
        description: "Store an LLM response in the cache. Call this after receiving a response to avoid re-paying for identical future requests.",
        inputSchema: {
            type: "object",
            properties: {
                messages:  { type: "array" },
                model:     { type: "string" },
                response:  { type: "object", description: "The full LLM response object to cache." },
                provider:  { type: "string", description: "Provider name (anthropic, openai, etc.)." },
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
