/**
 * Blackboard tools — shared SQLite-backed state store.
 * Agents write artifacts; downstream agents read them without direct coupling.
 */
export const blackboardTools = [
    {
        name: "blackboard_write",
        description: "Write an agent artifact to the shared blackboard. Use this to persist any agent output so downstream agents can read it.",
        inputSchema: {
            type: "object",
            properties: {
                run_id: { type: "string", description: "Unique identifier for the current pipeline run." },
                agent:  { type: "string", description: "Name of the agent writing the artifact (e.g. 'researcher')." },
                key:    { type: "string", description: "Artifact key (e.g. 'research_brief', 'audit_report')." },
                value:  { type: "object", description: "The artifact payload (any JSON-serialisable object)." },
            },
            required: ["run_id", "agent", "key", "value"],
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    {
        name: "blackboard_read",
        description: "Read the latest artifact from the blackboard for a given run, agent, and key.",
        inputSchema: {
            type: "object",
            properties: {
                run_id: { type: "string" },
                agent:  { type: "string" },
                key:    { type: "string" },
            },
            required: ["run_id", "agent", "key"],
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    {
        name: "blackboard_list",
        description: "List all artifact keys written by a specific agent in a run.",
        inputSchema: {
            type: "object",
            properties: {
                run_id: { type: "string" },
                agent:  { type: "string" },
            },
            required: ["run_id", "agent"],
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
];

export function handleBlackboard(db, toolName, args) {
    switch (toolName) {
        case "blackboard_write": {
            db.prepare(
                "INSERT INTO artifacts (run_id, agent, key, value) VALUES (?, ?, ?, ?)"
            ).run(args.run_id, args.agent, args.key, JSON.stringify(args.value));
            return { success: true, written: args.key };
        }
        case "blackboard_read": {
            const row = db.prepare(
                "SELECT value FROM artifacts WHERE run_id=? AND agent=? AND key=? ORDER BY id DESC LIMIT 1"
            ).get(args.run_id, args.agent, args.key);
            return row ? JSON.parse(row.value) : null;
        }
        case "blackboard_list": {
            const rows = db.prepare(
                "SELECT DISTINCT key FROM artifacts WHERE run_id=? AND agent=?"
            ).all(args.run_id, args.agent);
            return rows.map(r => r.key);
        }
        default:
            throw new Error(`Unknown blackboard tool: ${toolName}`);
    }
}
