import readline from "node:readline";

export class RpcError extends Error {
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}

export function invalid(message) {
    return new RpcError(-32602, message);
}

export class Peer {
    constructor(input, output) {
        this.output = output;
        this.handlers = new Map();
        this.pending = new Map();
        this.nextId = 0;
        this.closed = false;

        this.reader = readline.createInterface({ input, crlfDelay: Infinity });
        this.reader.on("line", line => this.receive(line));
        this.reader.on("close", () => this.close());
    }

    handle(method, handler) {
        this.handlers.set(method, handler);
    }

    send(message) {
        if (this.closed) return;
        this.output.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
    }

    error(id, code, message) {
        this.send({ id, error: { code, message } });
    }

    notify(method, params) {
        this.send({ method, params });
    }

    request(method, params, timeout, signal) {
        const id = "js-" + ++this.nextId;

        return new Promise((resolve, reject) => {
            if (this.closed) return reject(new Error("Connection closed"));

            const finish = (error, result) => {
                clearTimeout(timer);
                signal.removeEventListener("abort", abort);
                this.pending.delete(id);
                if (error) reject(error);
                else resolve(result);
            };
            const abort = () => finish(signal.reason);
            const timer = setTimeout(() => finish(new RpcError(-32001, "Request timed out")), timeout);

            signal.addEventListener("abort", abort);
            this.pending.set(id, finish);
            this.send({ id, method, params });
        });
    }

    receive(line) {
        let msg;
        try {
            msg = JSON.parse(line);
        } catch {
            return this.error(null, -32700, "Parse error");
        }

        if (msg?.jsonrpc !== "2.0") return this.error(null, -32600, "Invalid request");
        if ("method" in msg) this.onRequest(msg);
        else this.onResponse(msg);
    }

    async onRequest({ id, method, params }) {
        const badId = id != null && typeof id !== "string" && typeof id !== "number";
        if (badId || typeof method !== "string") return this.error(null, -32600, "Invalid request");

        try {
            const handler = this.handlers.get(method);
            if (!handler) throw new RpcError(-32601, "Method not found");

            const result = await handler(params ?? {});
            if (id !== undefined) this.send({ id, result: result ?? null });
        } catch (error) {
            const code = error instanceof RpcError ? error.code : -32603;
            if (id !== undefined) this.error(id, code, error.message);
        }
    }

    onResponse(msg) {
        const hasResult = "result" in msg;
        const hasError = "error" in msg;
        if (!("id" in msg) || hasResult === hasError) return this.error(null, -32600, "Invalid request");

        const finish = this.pending.get(msg.id);
        if (!finish) return;
        if (hasResult) return finish(null, msg.result);

        const { code, message } = msg.error ?? {};
        if (!Number.isInteger(code) || typeof message !== "string") {
            return finish(new RpcError(-32600, "Invalid error response"));
        }
        finish(new RpcError(code, message));
    }

    close() {
        if (this.closed) return;
        this.closed = true;
        for (const finish of this.pending.values()) finish(new Error("Connection closed"));
        this.reader.close();
    }
}
