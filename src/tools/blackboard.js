/**
 * Blackboard tools — shared SQLite-backed state store.
 * Agents write artifacts; downstream agents read them without direct coupling.
 */
export const blackboardTools = [
    {
        name: "blackboard_write",
        description:
            "Write an agent artifact to the shared blackboard so downstream agents can read it " +
            "without direct coupling. Use this to persist any agent output that another agent " +
            "in the pipeline needs: research briefs, audit reports, extracted data, intermediate " +
            "analysis. Each write is append-only (never overwrites); blackboard_read returns the " +
            "latest by insertion order. Use blackboard_list first to discover what keys an agent " +
            "has already written. Example: blackboard_write({run_id:'run-42', agent:'researcher', " +
            "key:'research_brief', value:{summary:'...', sources:[...]}}).",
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
        description:
            "Read the latest artifact from the blackboard for a given run, agent, and key. " +
            "Returns null if no artifact matches. Use this to retrieve a specific artifact a " +
            "downstream agent needs (e.g. the synthesis agent reading the researcher's " +
            "'research_brief'). If you don't know which keys exist, call blackboard_list first. " +
            "Returns the value object as originally written; no transformation.",
        inputSchema: {
            type: "object",
            properties: {
                run_id: { type: "string", description: "The pipeline run id the artifact belongs to." },
                agent:  { type: "string", description: "The agent that wrote the artifact." },
                key:    { type: "string", description: "The artifact key to read." },
            },
            required: ["run_id", "agent", "key"],
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    {
        name: "blackboard_list",
        description:
            "List all artifact keys written by a specific agent in a run. Use this to discover " +
            "what artifacts are available before reading them with blackboard_read. Returns an " +
            "array of key strings (empty if the agent has written nothing). Example: " +
            "blackboard_list({run_id:'run-42', agent:'researcher'}) -> ['research_brief', 'sources']. " +
            "Does not return artifact values, only their keys.",
        inputSchema: {
            type: "object",
            properties: {
                run_id: { type: "string", description: "The pipeline run id to list keys for." },
                agent:  { type: "string", description: "The agent whose artifacts to list." },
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
