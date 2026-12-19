import type { StarterTemplate } from './types';

export const STARTER_TEMPLATES: StarterTemplate[] = [
  {
    id: 'mcp-tool-sandbox',
    name: 'MCP Tool Sandbox',
    description: 'Pre-configured Node.js tool runner with secret redaction check and sample JSON handler.',
    image: 'node:22',
    cpus: 2,
    memoryMib: 512,
    suggestedName: 'mcp-agent-worker',
    defaultCommand: 'node src/tool.mjs',
    env: {
      NODE_ENV: 'sandbox',
      MCP_TRANSPORT: 'http-jsonrpc',
    },
    secrets: [
      {
        key: 'AGENT_API_KEY',
        value: 'msb_agent_key_4f8c',
        allowHosts: ['api.openai.com'],
      },
    ],
    files: [
      {
        path: 'README.md',
        content:
          '# MCP Tool Sandbox\n\nEdit `src/tool.mjs` and run `node src/tool.mjs` to test agent tool execution and secret redaction.\n',
      },
      {
        path: 'src/tool.mjs',
        content: `const input = { task: 'inspect-workspace', timestamp: new Date().toISOString() };
console.log(JSON.stringify({ ok: true, sandbox: process.env.SANDBOX_NAME, input }, null, 2));
console.log('Secret verification:', process.env.AGENT_API_KEY ? 'present' : 'missing');
`,
      },
    ],
  },
  {
    id: 'node-api-runner',
    name: 'Node.js Script Runner',
    description: 'Lightweight Node 22 environment for running untrusted JavaScript or ESM modules.',
    image: 'node:22',
    cpus: 2,
    memoryMib: 512,
    suggestedName: 'node-runner',
    defaultCommand: 'node index.mjs',
    env: {
      NODE_ENV: 'development',
    },
    secrets: [],
    files: [
      {
        path: 'README.md',
        content: '# Node.js Script Runner\n\nRun `node index.mjs` from the terminal pane.\n',
      },
      {
        path: 'index.mjs',
        content: `import os from 'node:os';

console.log('Node:', process.version);
console.log('CWD:', process.cwd());
console.log('CPUs visible:', os.cpus().length);
`,
      },
    ],
  },
  {
    id: 'python-eval-worker',
    name: 'Python Eval Worker',
    description: 'Isolated workspace pre-seeded with a Python evaluation harness for agent code generation.',
    image: 'python:3.12',
    cpus: 2,
    memoryMib: 1024,
    suggestedName: 'py-eval-sandbox',
    defaultCommand: 'python3 eval.py || node -e "console.log(\'Python fallback check\')"',
    env: {
      PYTHONUNBUFFERED: '1',
    },
    secrets: [],
    files: [
      {
        path: 'README.md',
        content: '# Python Eval Worker\n\nInspect `eval.py` or edit payloads inside `data/cases.json`.\n',
      },
      {
        path: 'eval.py',
        content: `import json
from pathlib import Path

cases = json.loads(Path("data/cases.json").read_text())
print(f"Loaded {len(cases['cases'])} test cases")
for item in cases["cases"]:
    print(" ->", item["id"], item["expected"])
`,
      },
      {
        path: 'data/cases.json',
        content: JSON.stringify(
          {
            cases: [
              { id: 'case-1', expected: 'ok' },
              { id: 'case-2', expected: 'redacted' },
            ],
          },
          null,
          2
        ),
      },
    ],
  },
  {
    id: 'blank-workspace',
    name: 'Blank Workspace',
    description: 'Clean minimal sandbox with a single README and default shell configuration.',
    image: 'alpine',
    cpus: 1,
    memoryMib: 256,
    suggestedName: 'clean-sandbox',
    defaultCommand: 'ls -la',
    env: {},
    secrets: [],
    files: [
      {
        path: 'README.md',
        content: '# Blank Sandbox\n\nReady for custom files and commands.\n',
      },
    ],
  },
];
