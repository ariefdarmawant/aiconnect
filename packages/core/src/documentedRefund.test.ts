// The refund the aiconnect-mcp-tools skill gives a site to copy, run as the document holds it. The browser may send one
// approved call again when the connection drops before the answer, and the first copy spends the approval token. Each
// copy reads the refund the first one made, since a visitor who reads that it was refused confirms it a second time.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import {
  APPROVAL_TOKEN_META, IDEMPOTENCY_KEY_META, issueApprovalToken, MemoryApprovalTokenStore, verifyApprovalToken,
} from './approvalToken.ts';
import { McpToolSource } from './mcpToolSource.ts';
import type { McpFetch } from './mcpToolSource.ts';

const APPROVAL_KEY = 'a key of 32 bytes for these tests';
const SKILL = new URL('../../../integrations/claude-code/skills/aiconnect-mcp-tools/SKILL.md', import.meta.url);

type Row = { key: unknown; visitor: unknown; order_id: unknown };

// The refunds table, whose idempotency_key column is unique. One transaction runs at a time, as a copy waits in
// PostgreSQL for the transaction that holds its key, and one that throws takes its rows back.
function refundsTable() {
  let rows: Row[] = [];
  let last: Promise<unknown> = Promise.resolve();
  const query = async (sql: string, [key, visitor, order]: unknown[]) => {
    if (!sql.startsWith('INSERT')) {
      return { rows: rows.filter((row) => row.key === key && row.visitor === visitor) };
    }
    const held = rows.some((row) => row.key === key);
    rows = held ? rows : [...rows, { key, visitor, order_id: order }];
    return { rows: [], rowCount: held ? 0 : 1 };
  };
  const transaction = (work: (run: typeof query) => Promise<unknown>) => {
    const ended = last.then(async () => {
      const before = rows;
      try {
        return await work(query);
      } catch (error) {
        rows = before;
        throw error;
      }
    });
    last = ended.catch(() => {});
    return ended;
  };
  return { db: { query, transaction }, orders: () => rows.map((row) => row.order_id) };
}

// A shop whose issue_refund is the skill's code block.
async function openShop(context: TestContext) {
  // A checkout on Windows ends its lines with CRLF.
  const blocks = [...readFileSync(SKILL, 'utf8').matchAll(/```ts\r?\n([\s\S]*?)```/g)].map(([, code]) => code);
  const block = blocks.find((code) => code.includes('registerTool(\'issue_refund\''));
  assert.ok(block, 'the skill registers issue_refund');
  const table = refundsTable();
  const scope = {
    db: table.db, inputSchema: z.object({ order: z.number() }), session: { id: 'ada' }, APPROVAL_KEY, randomUUID,
    store: new MemoryApprovalTokenStore(), APPROVAL_TOKEN_META, IDEMPOTENCY_KEY_META, verifyApprovalToken,
  };
  const code = stripTypeScriptTypes(block.replace(/^import .*$/gm, ''));
  const register = new Function('server', ...Object.keys(scope), code);
  const http = createServer(async (request, response) => {
    const server = new McpServer({ name: 'shop', version: '1.0.0' });
    register(server, ...Object.values(scope));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    await server.connect(transport);
    await transport.handleRequest(request, response);
  });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  context.after(() => {
    http.closeAllConnections();
    http.close();
  });
  return { url: `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`, orders: table.orders };
}

const isCall = (init?: RequestInit) => String(init?.body).includes('"tools/call"');

// The browser sends the call again once the shop answered the copy before it, and that answer was lost.
const oneAfterTheOther: McpFetch = async (url, init) => {
  if (isCall(init)) {
    await (await fetch(url, init)).text();
    await (await fetch(url, init)).text();
  }
  return fetch(url, init);
};

// Three copies reach the shop within milliseconds, and the page reads the answer of the last.
const atOnce: McpFetch = async (url, init) => {
  const copies = await Promise.all(Array.from({ length: isCall(init) ? 3 : 1 }, () => fetch(url, init)));
  return copies.at(-1)!;
};

const tokenFor = (order: number) => issueApprovalToken(
  { toolName: 'issue_refund', arguments: { order }, visitorId: 'ada', expiresAt: Date.now() + 60_000 }, APPROVAL_KEY);

for (const [when, fetchCopies] of [['one after the other', oneAfterTheOther], ['at once', atOnce]] as const) {
  test(`the skill's refund answers the copies of an approved call sent ${when} with the one it made`, async (t) => {
    const shop = await openShop(t);
    const source = new McpToolSource(shop.url, 'shop', { fetch: fetchCopies });
    const read = await source.callTool('issue_refund', { order: 7 }, { approvalToken: tokenFor(7) });
    assert.equal(read, 'Order 7 is refunded');
    assert.deepEqual(shop.orders(), [7]);
  });
}

test('the skill\'s refund makes none for a token that is missing, spent or for another order', async (t) => {
  const shop = await openShop(t);
  const source = new McpToolSource(shop.url);
  const approvalToken = tokenFor(7);
  assert.match(String(await source.callTool('issue_refund', { order: 7 })), /refused: malformed/);
  assert.match(String(await source.callTool('issue_refund', { order: 8 }, { approvalToken })), /refused: arguments/);
  assert.deepEqual(shop.orders(), []);
  assert.equal(await source.callTool('issue_refund', { order: 7 }, { approvalToken }), 'Order 7 is refunded');
  assert.match(String(await source.callTool('issue_refund', { order: 7 }, { approvalToken })), /refused: replayed/);
  assert.deepEqual(shop.orders(), [7]);
});
