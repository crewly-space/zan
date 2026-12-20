import { randomUUID } from "node:crypto";
import readline from "node:readline";

function getRules({ read, write, shell }) {
    const rules = { "*": "deny" };
    if (read) {
        rules.read = { "*": "allow", "*.env": "deny", "*.env.*": "deny", "*.env.example": "allow" };
        rules.glob = "allow";
        rules.grep = "allow";
        rules.list = "allow";
    }
    if (write) rules.edit = "allow";
    if (shell) rules.bash = "allow";
    return rules;
}

function parse(line) {
    try {
        return JSON.parse(line);
    } catch {
        return {};
    }
}

export class OpenCodeProvider {
    name = "opencode";
    capabilities = {
        streaming: true,
        cancellation: true,
        sessions: true,
        tools: [],
        simulated: false
    };

    constructor(processes) {
        this.processes = processes;
    }

    createSession({ cwd, model, systemPrompt, permissions }) {
        const agent = { mode: "primary", prompt: systemPrompt, permission: getRules(permissions) };
        const settings = { share: "disabled", agent: { zan: agent } };
        return { id: randomUUID(), cwd, model, settings, opencodeId: null };
    }

    async send(session, content, { signal, emit }) {
        const args = ["run", "--format", "json", "--agent", "zan"];
        if (session.model) args.push("--model", session.model);
        if (session.opencodeId) args.push("--session", session.opencodeId);

        const env = {
            ...process.env,
            PWD: session.cwd,
            OPENCODE_CONFIG_CONTENT: JSON.stringify(session.settings)
        };

        const { child, done } = this.processes.start("opencode", args, { cwd: session.cwd, env, signal, input: content });

        let text = "";
        let failure = null;

        readline.createInterface({ input: child.stdout }).on("line", line => {
            const { type, sessionID, part, error } = parse(line);
            if (sessionID) session.opencodeId = sessionID;

            if (type === "text") {
                const value = text ? "\n\n" + part.text : part.text;
                text += value;
                emit("message.delta", { text: value });
            }

            if (type === "tool_use") {
                const data = { name: part.tool, args: part.state.input };
                if (part.state.error) data.error = part.state.error;
                else data.result = part.state.output;
                emit("tool.completed", data);
            }

            if (type === "error") failure = error?.data?.message || "OpenCode error";
        });

        const { code, error, stderr } = await done;
        if (error) throw error;
        if (failure) throw new Error(failure);
        if (code !== 0) throw new Error(stderr.trim() || "OpenCode exited with code " + code);
        return text;
    }
}
