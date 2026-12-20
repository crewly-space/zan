import argparse
import asyncio
import os
from rpc import start_runtime


async def ask(args):
    done = asyncio.get_running_loop().create_future()

    async def on_event(event):
        kind = event["type"]
        data = event["data"]

        if kind == "message.delta":
            print(data["text"], end="", flush=True)
        elif kind == "tool.completed":
            target = next(iter(data["args"].values()), "")
            print(f"[{data['name']}] {str(target)[:100]}", flush=True)
            if "error" in data:
                print(f"  failed: {data['error']}", flush=True)
        elif kind in ("run.completed", "run.failed", "run.cancelled"):
            print()
            done.set_result(data.get("message"))

    config = {
        "agentId": "opencode-1",
        "role": "worker",
        "provider": "opencode",
        "cwd": os.path.abspath(args.cwd),
        "systemPrompt": "You are a careful coding agent.",
        "permissions": {"read": True, "write": args.write, "shell": args.shell},
    }
    if args.model:
        config["model"] = args.model

    async with start_runtime() as peer:
        peer.handlers["agent.event"] = on_event

        await peer.request("system.initialize", {"protocolVersion": "1.0"})
        await peer.request("agent.spawn", config)
        await peer.request("agent.send", {"agentId": "opencode-1", "runId": "run-1", "content": args.prompt})
        print("Working... (Ctrl+C to stop)", flush=True)

        await asyncio.wait([done, peer.reader_task], return_when=asyncio.FIRST_COMPLETED)

        if not done.done():
            raise SystemExit("The runtime stopped unexpectedly")

        error = done.result()
        if error:
            raise SystemExit(f"Run failed: {error}")


def main():
    parser = argparse.ArgumentParser(description="Send one prompt to OpenCode")
    parser.add_argument("prompt")
    parser.add_argument("--cwd", default=".")
    parser.add_argument("--model", help="provider/model, defaults to your OpenCode setting")
    parser.add_argument("--write", action="store_true", help="allow file edits")
    parser.add_argument("--shell", action="store_true", help="allow shell commands")
    args = parser.parse_args()

    try:
        asyncio.run(ask(args))
    except KeyboardInterrupt:
        raise SystemExit("\nStopped")


if __name__ == "__main__":
    main()
