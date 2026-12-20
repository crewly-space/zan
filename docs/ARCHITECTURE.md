# Architecture

## Control plane and execution plane

Python owns the CLI, task decomposition, templates, scheduling decisions, task completion and conversation history. Node.js owns agent registration, provider sessions, active runs, concurrency admission, subprocess management and normalized events. The concurrency limit rejects excess work immediately so Python decides when to retry.

```text
Python mock engine / CLI
└── Node.js runtime (persistent process)
    ├── Orchestrator agent (logical instance)
    ├── Worker agent 1 (logical instance)
    └── Worker agent 2 (logical instance)
```

Agents are in-memory objects. The OpenCode provider starts a subprocess for each run. The mock uses asynchronous JavaScript functions.

A provider needs `name`, `capabilities`, `createSession` and `send`, and must stop when `signal` aborts. See `mock.js` for the smallest example.

| Concept | Meaning | Owner |
|---|---|---|
| Agent | Logical instance with role and configuration | Runtime |
| Session | Provider-specific conversation context | Provider |
| Run | One prompt execution | Runtime |
| Process | Operating system child process | Process manager |
| Task | Work assignment and completion criteria | Python |
| Thread | Conversation history and user-visible context | Python |

There are two roles, orchestrator and worker. Sub-orchestrators are workers granted delegation tools by Python. Templates resolve to system prompts and tool lists before spawning. The runtime has no template catalog.

## Delegation

A provider calls the tool bridge. The bridge checks the configured allowlist, emits tool events and sends reverse RPC. Python records the task and returns acceptance. Python explicitly spawns workers and sends prompts. Acceptance and run completion are separate from task completion. Permission requests follow the same reverse path. The mock engine denies its example request.

## Replacing the demo

Keep the RPC peer and subprocess startup contract. Replace Demo with an engine that owns tasks, threads, templates and scheduling. Use event notifications to update state. A run acknowledgement establishes acceptance, and the terminal event establishes execution outcome. The engine can send directly to any agent. No provider-specific parsing is required in Python.

## Execution

```mermaid
sequenceDiagram
    participant P as Python engine
    participant R as Node runtime
    participant O as Orchestrator provider session
    participant W as Worker sessions
    P->>R: system.initialize
    R-->>P: ready
    P->>R: agent.spawn (orchestrator)
    P->>R: agent.send (plan)
    R-->>P: accepted
    R->>O: prompt
    O-->>R: delta
    R-->>P: agent.event
    O->>R: task.delegate
    R->>P: reverse task.delegate
    P-->>R: taskId, accepted
    R-->>O: tool result
    R-->>P: run.completed
    P->>R: agent.spawn (worker 1 and 2)
    par Worker 1
        P->>R: agent.send
        R->>W: coding prompt
        R-->>P: streamed events
    and Worker 2
        P->>R: agent.send
        R->>W: testing prompt
        R-->>P: streamed events
    end
    P->>R: agent.send (direct follow-up)
    W->>R: permission.request
    R->>P: reverse permission.request
    P-->>R: denied
    R-->>P: run.completed
    P->>R: agent.send (slow)
    P->>R: agent.cancel
    R-->>P: run.cancelled
    P->>R: agent.send (failure)
    R-->>P: run.failed
    P->>R: system.shutdown
    R-->>P: shutdown
```
