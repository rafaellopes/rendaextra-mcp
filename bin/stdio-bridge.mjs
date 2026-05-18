#!/usr/bin/env node
// stdio <-> HTTP bridge for the rendaextra.pt MCP server.
// Lets stdio-only clients (Claude Desktop, Cursor) talk to the hosted
// Streamable-HTTP endpoint. Reads newline-delimited JSON-RPC from stdin,
// forwards each message via POST, writes the JSON response to stdout.

const ENDPOINT = process.env.RENDAEXTRA_MCP_URL || 'https://www.rendaextra.pt/api/mcp';

import { createInterface } from 'node:readline';

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });

let pending = 0;
let inputClosed = false;

function write(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

function maybeExit() {
  if (inputClosed && pending === 0) process.exit(0);
}

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  pending++;
  handleLine(trimmed).finally(() => {
    pending--;
    maybeExit();
  });
});

async function handleLine(trimmed) {

  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    return; // ignore non-JSON noise
  }

  // Notifications (no id) get no response.
  const isNotification = msg.id === undefined || msg.id === null;

  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(msg)
    });

    if (res.status === 202 || res.status === 204) return; // accepted notification
    const text = await res.text();
    if (!text) return;
    const json = JSON.parse(text);
    if (!isNotification) write(json);
  } catch (err) {
    if (!isNotification) {
      write({
        jsonrpc: '2.0',
        id: msg.id ?? null,
        error: { code: -32603, message: `Bridge error: ${err.message}` }
      });
    }
  }
}

rl.on('close', () => {
  inputClosed = true;
  maybeExit();
});
