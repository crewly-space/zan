import { spawn } from "node:child_process";

export class ProcessManager {
    active = new Set();

    start(command, args, { cwd, env, signal, input }) {
        const child = spawn(command, args, { cwd, env, detached: true });
        this.active.add(child);

        let stderr = "";
        let error = null;
        child.stderr.on("data", data => stderr += data);
        child.on("error", value => error = value);

        const stop = () => this.stop(child);
        signal.addEventListener("abort", stop);

        const done = new Promise(resolve => {
            child.on("close", code => {
                signal.removeEventListener("abort", stop);
                this.active.delete(child);
                resolve({ code, error, stderr });
            });
        });

        child.stdin.on("error", () => {});
        child.stdin.end(input);
        return { child, done };
    }

    stop(child) {
        this.kill(child, "SIGTERM");
        setTimeout(() => this.kill(child, "SIGKILL"), 500).unref();
    }

    kill(child, signal) {
        if (!this.active.has(child)) return;
        try {
            process.kill(-child.pid, signal);
        } catch {}
    }

    shutdown() {
        for (const child of this.active) this.kill(child, "SIGKILL");
    }
}
