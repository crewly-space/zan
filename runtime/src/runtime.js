import { MockProvider } from "./providers/mock.js";
import { OpenCodeProvider } from "./providers/opencode.js";
import { AgentManager } from "./agents/manager.js";
import { ProcessManager } from "./processes/manager.js";
import { RpcError, invalid } from "./rpc/peer.js";

export class Runtime {
    constructor(peer) {
        this.peer = peer;
        this.initialized = false;
        this.processes = new ProcessManager();
        this.providers = {
            mock: new MockProvider(),
            opencode: new OpenCodeProvider(this.processes)
        };
        this.agents = new AgentManager(peer, this.providers);

        peer.handle("system.initialize", params => this.initialize(params));
        peer.handle("system.ping", () => ({ status: "pong" }));
        peer.handle("system.shutdown", async () => {
            await this.shutdown();
            setImmediate(() => peer.close());
            return { status: "shutdown" };
        });

        this.handle("provider.list", () => {
            return Object.values(this.providers).map(p => ({ name: p.name, capabilities: p.capabilities }));
        });
        this.handle("agent.spawn", params => this.agents.spawn(params));
        this.handle("agent.send", params => this.agents.send(params));
        this.handle("agent.cancel", params => this.agents.cancel(params));
        this.handle("agent.terminate", params => this.agents.terminate(params.agentId));
        this.handle("agent.status", params => this.agents.status(params.agentId));
        this.handle("agent.list", () => this.agents.list());
    }

    handle(method, handler) {
        this.peer.handle(method, params => {
            if (!this.initialized || this.agents.closing) throw new RpcError(-32003, "Runtime unavailable");
            if (typeof params !== "object" || Array.isArray(params)) throw invalid("Expected object params");
            return handler(params);
        });
    }

    initialize(params) {
        if (params.protocolVersion !== "1.0") throw new RpcError(-32000, "Protocol version mismatch");
        if (this.initialized) throw new RpcError(-32003, "Already initialized");

        const limit = params.maxConcurrentAgents ?? 4;
        if (!Number.isInteger(limit) || limit < 1) throw invalid("Invalid concurrency limit");

        this.agents.limit = limit;
        this.initialized = true;
        return {
            protocolVersion: "1.0",
            runtimeVersion: "0.1.0",
            providers: Object.keys(this.providers),
            status: "ready"
        };
    }

    async shutdown() {
        await this.agents.shutdown();
        await this.processes.shutdown();
    }
}
