/**
 * Info tool — lightweight, read-only introspection for this spoke.
 * Returns the spoke name, version, and the list of available tool names so a
 * client can discover the surface without calling any stateful tool.
 *
 * The tool list and version are injected by the server (single source of truth
 * lives in server.js / package.json), so this stays decoupled from the registry.
 */
export const infoTools = [
    {
        name: "toolkit_info",
        description: "Lightweight introspection: returns this spoke name, version, and the list of available tool names. Read-only; takes no arguments.",
        inputSchema: {
            type: "object",
            properties: {},
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
];

export function handleInfo(toolName, { name, version, toolNames }) {
    switch (toolName) {
        case "toolkit_info":
            return { name, version, tools: toolNames };
        default:
            throw new Error(`Unknown info tool: ${toolName}`);
    }
}
