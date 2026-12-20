import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, before, test } from "node:test";
import { ProcessManager } from "../src/processes/manager.js";
import { OpenCodeProvider } from "../src/providers/opencode.js";

const script = `#!/usr/bin/env node
const { spawn } = require("node:child_process");
const print = event => console.log(JSON.stringify({ sessionID: "ses_1", ...event }));
const prompt = require("node:fs").readFileSync(0, "utf8");

if (prompt === "crash") {
    console.error("boom");
    process.exitCode = 3;
} else if (prompt === "error") {
    print({ type: "error", error: { data: { message: "bad model" } } });
    process.exitCode = 1;
} else if (prompt === "hang") {
    const child = spawn("sleep", ["30"], { stdio: "inherit" });
    print({ type: "text", part: { text: String(child.pid) } });
} else {
    console.log("not json");
    print({ type: "tool_use", part: { tool: "read", state: { status: "completed", input: { filePath: "a" }, output: "hi" } } });
    print({ type: "tool_use", part: { tool: "bash", state: { status: "error", input: {}, error: "denied" } } });
    print({ type: "text", part: { text: prompt } });
    print({ type: "text", part: { text: process.argv.slice(2).join(" ") } });
}
`;

const provider = new OpenCodeProvider(new ProcessManager());
const path = process.env.PATH;
const signal = new AbortController().signal;
let cwd;

before(async () => {
    cwd = await mkdtemp(join(tmpdir(), "zan-"));
    await writeFile(join(cwd, "opencode"), script, { mode: 0o755 });
    process.env.PATH = cwd + delimiter + path;
});

after(async () => {
    process.env.PATH = path;
    await rm(cwd, { recursive: true });
});

function createSession(permissions = { read: false, write: false, shell: false }, directory = cwd) {
    return provider.createSession({ cwd: directory, model: "some/model", systemPrompt: "Be nice.", permissions });
}

test("sends prompt and continues session", async () => {
    const session = await createSession();
    const events = [];
    const emit = (type, data) => events.push({ type, data });

    const text = await provider.send(session, '--odd "prompt"', { signal, emit });
    assert.equal(text, '--odd "prompt"\n\nrun --format json --agent zan --model some/model');
    assert.deepEqual(events[0], { type: "tool.completed", data: { name: "read", args: { filePath: "a" }, result: "hi" } });
    assert.deepEqual(events[1], { type: "tool.completed", data: { name: "bash", args: {}, error: "denied" } });
    assert.equal(events[2].data.text + events[3].data.text, text);

    assert.match(await provider.send(session, "again", { signal, emit }), /--session ses_1$/);
});

test("denies by default", async () => {
    const none = await createSession();
    assert.deepEqual(none.settings.agent.zan.permission, { "*": "deny" });

    const some = await createSession({ read: false, write: true, shell: true });
    assert.deepEqual(some.settings.agent.zan.permission, { "*": "deny", edit: "allow", bash: "allow" });
});

test("reports errors", async () => {
    const emit = () => {};
    await assert.rejects(provider.send(await createSession(), "error", { signal, emit }), /bad model/);
    await assert.rejects(provider.send(await createSession(), "crash", { signal, emit }), /boom/);
    await assert.rejects(provider.send(await createSession(undefined, "/does/not/exist"), "hi", { signal, emit }), /ENOENT/);
});

test("cancel kills child processes too", async () => {
    const session = await createSession();
    const controller = new AbortController();
    let pid;

    const emit = (type, data) => {
        pid = Number(data.text);
        controller.abort();
    };

    await assert.rejects(provider.send(session, "hang", { signal: controller.signal, emit }));
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
});
