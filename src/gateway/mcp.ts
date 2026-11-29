import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { Gateway, ToolParam, ToolSpec } from './gateway.js';

function shapeFor(params: ToolParam[]): Record<string, z.ZodTypeAny> {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const p of params) {
    let t: z.ZodTypeAny;
    if (p.type === 'number') t = z.number();
    else if (p.type === 'boolean') t = z.boolean();
    else if (p.enum && p.enum.length > 0) t = z.enum(p.enum as [string, ...string[]]);
    else t = z.string().max(p.name === 'content' ? 2_000_000 : 300);
    t = t.describe(p.description);
    shape[p.name] = p.required ? t : t.optional();
  }
  return shape;
}

function annotationsFor(spec: ToolSpec) {
  if (spec.kind === 'read') return { title: spec.title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
  if (spec.kind === 'save') return { title: spec.title, readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
  return { title: spec.title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
}

/** An MCP server that exposes the gateway's tools. Everything Claude receives passes through Gateway.call. */
export function createMcpServer(gateway: Gateway, version: string, extraInstructions = ''): McpServer {
  const server = new McpServer(
    { name: 'controlwright-gateway', title: 'Controlwright masking gateway', version },
    { instructions: `${gateway.instructions}${extraInstructions ? ` ${extraInstructions}` : ''}` },
  );
  for (const spec of gateway.tools) {
    server.registerTool(
      spec.name,
      { title: spec.title, description: spec.description, inputSchema: shapeFor(spec.params), annotations: annotationsFor(spec) },
      async (args: Record<string, unknown>) => {
        const out = await gateway.call(spec.name, args ?? {});
        return { content: [{ type: 'text' as const, text: out.text }], ...(out.isError ? { isError: true } : {}) };
      },
    );
  }
  return server;
}
