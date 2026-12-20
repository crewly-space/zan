import { stat } from "node:fs/promises";
import { RpcError, invalid } from "../rpc/peer.js";

function isText(value) {
    return typeof value === "string" && value !== "";
}

function checkConfig(config) {
    const { agentId, cwd, systemPrompt, model, role, tools, permissions } = config;

    if (!isText(agentId) || !isText(cwd) || !isText(systemPrompt)) throw invalid("Invalid agent configuration");
    if (model !== undefined && !isText(model)) throw invalid("Invalid model");
    if (role !== "orchestrator" && role !== "worker") throw invalid("Invalid role or tools");
    if (!Array.isArray(tools)) throw invalid("Invalid role or tools");

    if (!permissions || Object.keys(permissions).length !== 3) throw invalid("Invalid permissions");
    for (const key of ["read", "write", "shell"]) {
        if (typeof permissions[key] !== "boolean") throw invalid("Invalid permissions");
    }
}

function checkResult(name, result) {
    if (name === "permission.request" && typeof result?.granted !== "boolean") {
        throw new Error("Invalid permission decision");
    }
    if (name === "task.delegate" && (typeof result?.accepted !== "boolean" || typeof result?.taskId !== "string")) {
        throw new Error("Invalid delegation result");
    }
}

export class AgentManager {
    constructor(peer, providers) {
        this.peer = peer;
        this.providers = providers;
        this.agents = new Map();
        this.spawning = new Set();
        this.limit = 4;
        this.closing = false;
        this.eventId = 0;
    }

    get(id) {
        const agent = this.agents.get(id);
        if (!agent) throw new RpcError(-32004, "Unknown agent");
        return agent;
    }

    status(id) {
        const agent = this.get(id);
        return {
            agentId: id,
            role: agent.config.role,
            provider: agent.provider.name,
            status: agent.status,
            sessionId: agent.session.id,
            runId: agent.run ? agent.run.id : null
        };
    }

    list() {
        return [...this.agents.keys()].map(id => this.status(id));
    }

    event(agent, run, type, data = {}) {
        const source = run || agent;
        source.sequence++;
        this.eventId++;

        this.peer.notify("agent.event", {
            eventId: "evt-" + this.eventId,
            agentId: agent.id,
            runId: run ? run.id : null,
            sequence: source.sequence,
            type,
            data
        });
    }

    async spawn(params) {
        const config = { ...params };
        config.provider ??= "mock";
        config.tools ??= [];
        checkConfig(config);

        const id = config.agentId;
        if (this.agents.has(id) || this.spawning.has(id)) throw new RpcError(-32002, "Duplicate agent ID");

        if (!Object.hasOwn(this.providers, config.provider)) throw invalid("Unknown provider: " + config.provider);
        const provider = this.providers[config.provider];

        for (const tool of config.tools) {
            if (!provider.capabilities.tools.includes(tool)) throw invalid("Unsupported tool");
        }

        this.spawning.add(id);
        const folder = await stat(config.cwd).catch(() => null);
        this.spawning.delete(id);

        if (!folder || !folder.isDirectory()) throw invalid("cwd must be a directory");
        if (this.closing) throw new RpcError(-32003, "Runtime shutting down");

        const agent = {
            id,
            config,
            provider,
            session: provider.createSession(config),
            status: "ready",
            run: null,
            runIds: new Set(),
            stopping: null,
            sequence: 0
        };
        this.agents.set(id, agent);

        this.event(agent, null, "agent.started", { role: config.role });
        this.event(agent, null, "session.created", { sessionId: agent.session.id });
        return this.status(id);
    }

    send({ agentId, runId, content }) {
        const agent = this.get(agentId);
        if (!isText(runId) || typeof content !== "string") throw invalid("Invalid run");
        if (agent.stopping || agent.run || agent.runIds.has(runId)) throw new RpcError(-32003, "Agent unavailable");

        const running = [...this.agents.values()].filter(a => a.run);
        if (running.length >= this.limit) throw new RpcError(-32003, "Concurrency limit reached");

        const run = { id: runId, sequence: 0, controller: new AbortController() };
        agent.run = run;
        agent.runIds.add(runId);
        agent.status = "running";

        run.done = new Promise(resolve => {
            setImmediate(() => resolve(this.execute(agent, run, content)));
        });
        return { agentId, runId, accepted: true };
    }

    async execute(agent, run, content) {
        const signal = run.controller.signal;
        let result = "completed";
        let data = {};

        this.event(agent, run, "agent.status.changed", { status: "running" });
        this.event(agent, run, "run.started");

        try {
            signal.throwIfAborted();
            const text = await agent.provider.send(agent.session, content, {
                signal,
                emit: (type, data) => this.event(agent, run, type, data),
                tool: (name, args) => this.tool(agent, run, name, args)
            });
            signal.throwIfAborted();
            this.event(agent, run, "message.completed", { text });
        } catch (error) {
            result = signal.aborted ? "cancelled" : "failed";
            data = { message: error.message };
        }

        agent.run = null;
        agent.status = result === "completed" ? "ready" : result;
        this.event(agent, run, "agent.status.changed", { status: agent.status });
        this.event(agent, run, "run." + result, data);
    }

    async tool(agent, run, name, args) {
        if (!agent.config.tools.includes(name)) throw new Error("Tool not allowed: " + name);

        const signal = run.controller.signal;
        signal.throwIfAborted();
        this.event(agent, run, "tool.started", { name, args });

        try {
            const result = await this.peer.request(name, { ...args, callerAgentId: agent.id }, 5000, signal);
            signal.throwIfAborted();
            checkResult(name, result);
            this.event(agent, run, "tool.completed", { name, result });
            return result;
        } catch (error) {
            if (!signal.aborted) this.event(agent, run, "tool.completed", { name, error: error.message });
            throw error;
        }
    }

    cancel({ agentId, runId }) {
        const agent = this.get(agentId);
        if (!agent.run || agent.run.id !== runId) throw new RpcError(-32003, "Run not active");
        agent.run.controller.abort();
        return { accepted: true };
    }

    terminate(id) {
        const agent = this.get(id);
        if (!agent.stopping) agent.stopping = this.stop(agent);
        return agent.stopping;
    }

    async stop(agent) {
        if (agent.run) {
            agent.run.controller.abort();
            await agent.run.done;
        }

        agent.status = "terminated";
        this.event(agent, null, "agent.status.changed", { status: "terminated" });
        this.event(agent, null, "agent.terminated");
        return this.status(agent.id);
    }

    async shutdown() {
        this.closing = true;
        await Promise.all([...this.agents.keys()].map(id => this.terminate(id)));
    }
}
