#!/usr/bin/env node
/**
 * MCP Agent Toolkit Server
 *
 * Exposes agent-kernel tools (blackboard, SCAR memory, response cache)
 * as MCP-standard tools any Claude or GPT agent can call.
 *
 * Transport: stdio (standard MCP pattern — works with Claude Desktop,
 * Claude Code, and any MCP-compatible client). This file is the bin target,
 * so it is launchable via `npx github:shubham0086/mcp-agent-toolkit`.
 *
 * Storage: SQLite at <pkg>/data/toolkit.db by default. Set
 * MCP_AGENT_TOOLKIT_DATA_DIR to a stable path to make memory persist across
 * runs (recommended when launched via npx, whose package dir is ephemeral).
 */
import { Server }           from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
    CallToolRequestSchema,
    ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { mkdirSync, existsSync } from 'fs';
import { join, dirname }    from 'path';
import { fileURLToPath }    from 'url';

import { openDb }           from './db.js';
import { blackboardTools, handleBlackboard } from './tools/blackboard.js';
import { scarTools, handleScars }            from './tools/scars.js';
import { cacheTools, handleCache }           from './tools/cache.js';
import { infoTools, handleInfo }             from './tools/info.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR  = process.env.MCP_AGENT_TOOLKIT_DATA_DIR || join(__dirname, '..', 'data');

if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });

const db     = openDb(join(DATA_DIR, 'toolkit.db'));
const SPOKE  = { name: 'mcp-agent-toolkit', version: '1.1.0' };
const server = new Server(
    { name: SPOKE.name, version: SPOKE.version },
    { capabilities: { tools: {} } }
);

const ALL_TOOLS = [...blackboardTools, ...scarTools, ...cacheTools, ...infoTools];

server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: ALL_TOOLS,
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;

    try {
        let result;

        if (name.startsWith('blackboard_')) {
            result = handleBlackboard(db, name, args);
        } else if (name.startsWith('scar_')) {
            result = handleScars(db, name, args);
        } else if (name.startsWith('cache_')) {
            result = handleCache(db, name, args);
        } else if (name === 'toolkit_info') {
            result = handleInfo(name, {
                name: SPOKE.name,
                version: SPOKE.version,
                toolNames: ALL_TOOLS.map(t => t.name),
            });
        } else {
            throw new Error(`Unknown tool: ${name}`);
        }

        return {
            content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        };
    } catch (err) {
        return {
            content: [{ type: 'text', text: `Error: ${err.message}` }],
            isError: true,
        };
    }
});

const transport = new StdioServerTransport();
await server.connect(transport);
