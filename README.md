# Multi-agent coding runtime — PoC

A small educational prototype with a Python control plane and a persistent Node.js execution plane. Both peers communicate using JSON-RPC 2.0 over newline-delimited stdin/stdout.


## Requirements

- Node.js 24 LTS
- pnpm
- Python 3.12+
- [OpenCode](https://opencode.ai) on your `PATH`, only for the `opencode` provider (tested with 1.18.3)

There are no third-party runtime dependencies. From the repository root:

```sh
python3 mock-engine/main.py
python3 -m unittest discover -s mock-engine -p 'test_*.py'
(cd runtime && node --test)
```

To talk to a real OpenCode agent:

```sh
python3 mock-engine/opencode.py "Explain this project" --cwd . --model provider/model
```

It is read-only unless you pass `--write` or `--shell`. Without `--model` it uses your OpenCode default, which may cost money.

The runtime entry point is `node runtime/src/index.js`. It expects JSON messages on stdin. The demo supplies those messages and renders events on the terminal.

## Layout

- `runtime/src/runtime.js` — RPC methods and provider registry.
- `runtime/src/agents/manager.js` — agent state, events and reverse tool requests.
- `runtime/src/rpc/peer.js` — NDJSON communication.
- `runtime/src/providers/mock.js` — simulated provider.
- `runtime/src/providers/opencode.js` — runs the OpenCode CLI.
- `runtime/src/processes/manager.js` — child processes.
- `mock-engine/` — replaceable scripted Python client, OpenCode example and integration test.
- `protocol/` — wire contract, examples and schemas.
- `docs/ARCHITECTURE.md` — ownership and execution flow.

## Scope and limitations

The RPC connection, process lifecycle, concurrency, event streaming, reverse calls and cancellation are real. The mock provider simulates responses, coding work, permission decisions and session continuity. It stores a turn counter and the previous prompt and performs no workspace I/O. Permission flags are validated but nothing here provides an OS sandbox. Unknown tools and policy keys are rejected.

The OpenCode provider starts one `opencode run` process per run and resumes the same OpenCode session on later runs. Some things to know:

- Text arrives in whole blocks, not token by token.
- Permissions become OpenCode rules and anything not granted is denied. `shell` can also read and write files, so treat it as full access.
- It cannot call `task.delegate` or `permission.request` yet, so it works best as a worker.
- OpenCode retries rate limits silently, so a run can look stuck until you cancel it.
- Cancelling stops the whole process group (macOS and Linux only).

Claude Code is not integrated yet. The protocol is a single-message NDJSON subset of JSON-RPC, with no batches. All state is volatile.

## Next steps

- JavaScript developer — connect `task.delegate` and `permission.request` to OpenCode, and add more providers.
- Python developer — replace the scripted demo with task and thread management, template resolution and user interaction using the existing protocol.
