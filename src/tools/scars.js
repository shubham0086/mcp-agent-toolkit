import crypto from 'crypto';

/**
 * SCAR tools — failure memory lookup and storage.
 * Hash the failure signature, retrieve the known resolution if it exists.
 */
export const scarTools = [
    {
        name: "scar_lookup",
        description: "Look up whether a failure pattern has been seen and resolved before. Returns the resolution if found, null otherwise.",
        inputSchema: {
            type: "object",
            properties: {
                agent:      { type: "string", description: "Agent name where the failure occurred." },
                error_type: { type: "string", description: "Error class or type string (e.g. 'JSONDecodeError', 'RateLimitError')." },
                context:    { type: "string", description: "Brief context snippet (first 200 chars of the failed prompt or task)." },
            },
            required: ["agent", "error_type"],
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    {
        name: "scar_record",
        description: "Record a new failure resolution in SCAR memory so it can be retrieved next time.",
        inputSchema: {
            type: "object",
            properties: {
                agent:      { type: "string" },
                error_type: { type: "string" },
                context:    { type: "string" },
                resolution: { type: "string", description: "What fixed the failure (prompt change, retry strategy, fallback used, etc.)." },
            },
            required: ["agent", "error_type", "resolution"],
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
];

function sigHash(agent, errorType, context = '') {
    const raw = `${agent}::${errorType}::${context.slice(0, 200)}`;
    return crypto.createHash('sha256').update(raw).digest('hex');
}

export function handleScars(db, toolName, args) {
    switch (toolName) {
        case "scar_lookup": {
            const hash = sigHash(args.agent, args.error_type, args.context || '');
            const row  = db.prepare("SELECT resolution FROM scars WHERE sig_hash=?").get(hash);
            return row ? { found: true, resolution: row.resolution } : { found: false };
        }
        case "scar_record": {
            const hash = sigHash(args.agent, args.error_type, args.context || '');
            db.prepare(
                `INSERT OR REPLACE INTO scars (sig_hash, agent, error_type, context, resolution)
                 VALUES (?, ?, ?, ?, ?)`
            ).run(hash, args.agent, args.error_type, args.context || '', args.resolution);
            return { recorded: true, hash };
        }
        default:
            throw new Error(`Unknown SCAR tool: ${toolName}`);
    }
}
