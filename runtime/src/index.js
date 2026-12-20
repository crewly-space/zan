import { Peer } from "./rpc/peer.js";
import { Runtime } from "./runtime.js";

const peer = new Peer(process.stdin, process.stdout);
const runtime = new Runtime(peer);

peer.reader.on("close", async () => {
    process.stdin.pause();
    try {
        await runtime.shutdown();
    } catch (error) {
        console.error(error);
        process.exitCode = 1;
    }
});

process.once("SIGINT", () => peer.close());
process.once("SIGTERM", () => peer.close());
