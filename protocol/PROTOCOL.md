# JSON-RPC protocol 1.0

UTF-8 NDJSON over standard streams. Each message is one JSON object followed by a newline. Stdout carries protocol messages exclusively. Diagnostics go to stderr. Both peers independently dispatch incoming requests while awaiting responses. IDs are unique per initiating peer (py-N and js-N). A request has jsonrpc, id, method and optional params. A notification omits id. Responses carry the same id and exactly one of result or error. Batch messages are unsupported.

## Methods

All parameters below are objects. Empty parameters may be omitted. Strings are required unless specified. The default request timeout is five seconds on each peer. Timeout abandons local correlation, so use agent.cancel to cancel an accepted run.

| Method | Parameters | Result |
|---|---|---|
| system.initialize | protocolVersion: string, maxConcurrentAgents?: positive integer (4) | protocolVersion, runtimeVersion, providers: string[], status: ready |
| system.ping | {} | status: pong |
| system.shutdown | {} | status: shutdown |
| provider.list | {} | array of {name, capabilities} |
| agent.spawn | agentId, role, provider? (mock), cwd, systemPrompt, model?, tools? (empty string array), permissions | AgentSnapshot |
| agent.send | agentId, runId, content | agentId, runId, accepted: true |
| agent.cancel | agentId, runId | accepted: true |
| agent.terminate | agentId | AgentSnapshot |
| agent.status | agentId | AgentSnapshot |
| agent.list | {} | AgentSnapshot[] |

AgentSnapshot contains agentId, role, provider, status, sessionId (strings), and runId (string or null). Role is orchestrator or worker. Permissions require boolean read, write and shell. Unknown policy keys are rejected. The mock declares simulated capabilities and never accesses the workspace. Its allowed tools are task.delegate and permission.request. The opencode provider accepts an optional model ("provider/model"), allows no engine tools and enforces permissions with OpenCode rules. Its sessionId is assigned by the runtime and is not the OpenCode session ID. Provider capabilities contain streaming, cancellation, sessions and simulated booleans and tools (string array).

Initialization is required before provider and agent methods. Ping and shutdown can occur before initialization. Protocol version must equal 1.0.

## Reverse requests (runtime to engine)

| Method | Parameters | Result |
|---|---|---|
| task.delegate | callerAgentId, title, templateId, description | taskId: string, accepted: boolean |
| permission.request | callerAgentId, permission, reason | granted: boolean |

Only configured tools can be invoked. A delegation result goes back to the provider. Python separately issues spawn requests. Permission grants in this PoC are simulated decisions only.

## Events

Notifications use method agent.event. Params contain eventId (unique string), agentId, runId (string or null), sequence (positive integer), type and data (object). Sequence increases separately for each run, and separately for agent-level events without a runId.

| Event | Data |
|---|---|
| agent.started | role |
| agent.status.changed | status |
| session.created | sessionId |
| run.started | {} |
| message.delta | text |
| message.completed | text (complete response) |
| tool.started | name, args |
| tool.completed | name, result or error (string), args (opencode only) |
| run.completed | {} |
| run.cancelled | message |
| run.failed | message |
| agent.terminated | {} |

Agent creation and session events can precede the spawn response. Send acknowledges before execution starts. Each accepted run has exactly one terminal event during a live connection. Cancellation is cooperative and may interrupt a pending tool request. A cancelled tool may omit tool.completed. OpenCode reports its own tools only once they finish, so they have no tool.started. Terminal events follow the final status change.

## Lifecycle

Ready, failed and cancelled agents can accept a new run. Running agents reject overlapping runs. Completion returns the agent to ready, failure sets failed, cancellation sets cancelled. Termination cancels any active run, closes the session and sets terminated. Terminated agents remain visible and cannot be reused. Agent IDs and per-agent run IDs cannot be reused during the process lifetime. The active-run limit applies across all agents. There is no runtime queue. Shutdown stops admission and terminates registered agents, including their subprocesses, before responding.

## Errors

An error response has id and error containing integer code and message (string).

| Code | Meaning |
|---|---|
| -32700 | Invalid JSON |
| -32600 | Invalid request envelope |
| -32601 | Unknown method |
| -32602 | Invalid parameters, unknown provider or unsupported tool/policy |
| -32603 | Unexpected handler exception |
| -32000 | Protocol version mismatch |
| -32001 | Local JavaScript request timeout |
| -32002 | Duplicate agent ID |
| -32003 | Invalid lifecycle state, duplicate run, concurrency limit or unavailable runtime |
| -32004 | Unknown agent |

Python timeouts raise asyncio.TimeoutError locally. Connection closure rejects pending requests. Provider execution failures are delivered as run.failed events.
