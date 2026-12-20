import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";

export class MockProvider {
    name = "mock";
    capabilities = {
        streaming: true,
        cancellation: true,
        sessions: true,
        tools: ["task.delegate", "permission.request"],
        simulated: true
    };

    createSession(config) {
        return { id: randomUUID(), role: config.role, turns: 0, lastPrompt: null };
    }

    async send(session, content, { signal, emit, tool }) {
        const orchestrator = session.role === "orchestrator";
        const wait = content.includes("[slow]") ? 500 : 60;
        const previous = session.lastPrompt;
        const turn = ++session.turns;
        session.lastPrompt = content;

        let text = "";
        async function say(value) {
            await delay(wait, undefined, { signal });
            text += value;
            emit("message.delta", { text: value });
        }

        await say(orchestrator ? "Creating execution plan..." : "Working on " + content);
        if (content.includes("[fail]")) throw new Error("Simulated provider failure");

        let last = " Done.";

        if (orchestrator && content.includes("authentication")) {
            const result = await tool("task.delegate", {
                title: "Implement authentication",
                templateId: "coder",
                description: "Create login endpoints and coordinate tests."
            });
            last = ` Delegation accepted: ${result.accepted}.`;
        }

        if (content.includes("[permission]")) {
            const result = await tool("permission.request", {
                permission: "write",
                reason: "Simulated file edit"
            });
            last = ` Permission granted: ${result.granted}.`;
        }

        let info = ` Session turn ${turn}.`;
        if (previous) info += ` Previous prompt: ${previous}.`;

        await say(info);
        await say(last);
        return text;
    }
}
