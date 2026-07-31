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
    {
        name: "scar_history",
        description: "Return every resolution ever recorded for a failure signature, oldest first, "
            + "including superseded ones. Answers 'what did we believe before, and when did it change'.",
        inputSchema: {
            type: "object",
            properties: {
                agent:      { type: "string" },
                error_type: { type: "string" },
                context:    { type: "string" },
            },
            required: ["agent", "error_type"],
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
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
            // The CURRENT belief is the un-superseded row. Superseded rows stay in the table
            // and stay queryable; they are simply not what we believe now.
            const row = db.prepare(
                "SELECT id, resolution FROM scars WHERE sig_hash=? AND superseded_by IS NULL"
            ).get(hash);
            if (!row) return { found: false };
            // revision = how many times this signature's resolution has been revised. 0 means
            // the original. Surfacing it means a caller can tell a settled belief from a
            // contested one without a second query.
            const { n } = db.prepare("SELECT count(*) AS n FROM scars WHERE sig_hash=?").get(hash);
            return { found: true, resolution: row.resolution, id: row.id, revision: n - 1 };
        }
        case "scar_record": {
            const hash = sigHash(args.agent, args.error_type, args.context || '');
            const prior = db.prepare(
                "SELECT id, resolution FROM scars WHERE sig_hash=? AND superseded_by IS NULL"
            ).get(hash);

            // Re-recording the SAME resolution is a reinforcement, not a revision. Chaining it
            // would inflate the revision count and make a stable belief look contested.
            if (prior && prior.resolution === args.resolution) {
                return { recorded: true, hash, id: prior.id, unchanged: true };
            }

            const info = db.prepare(
                `INSERT INTO scars (sig_hash, agent, error_type, context, resolution)
                 VALUES (?, ?, ?, ?, ?)`
            ).run(hash, args.agent, args.error_type, args.context || '', args.resolution);
            const newId = Number(info.lastInsertRowid);

            // Point the OLD row at the new one. The old resolution is preserved verbatim —
            // this is the whole difference from INSERT OR REPLACE.
            if (prior) {
                db.prepare("UPDATE scars SET superseded_by=? WHERE id=?").run(newId, prior.id);
            }
            return {
                recorded: true, hash, id: newId,
                ...(prior ? { supersededId: prior.id, previousResolution: prior.resolution } : {}),
            };
        }
        case "scar_history": {
            // Answers "what did we believe, and when did it change" — impossible before, because
            // the previous belief was overwritten.
            const hash = sigHash(args.agent, args.error_type, args.context || '');
            const rows = db.prepare(
                `SELECT id, agent, error_type, resolution, superseded_by, ts
                 FROM scars WHERE sig_hash=? ORDER BY id ASC`
            ).all(hash);
            return { hash, count: rows.length, history: rows };
        }
        default:
            throw new Error(`Unknown SCAR tool: ${toolName}`);
    }
}
