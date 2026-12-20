import asyncio
import json
from contextlib import asynccontextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class RpcError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


class Peer:
    def __init__(self, reader, writer):
        self.reader = reader
        self.writer = writer
        self.handlers = {}
        self.pending = {}
        self.tasks = set()
        self.counter = 0
        self.lock = asyncio.Lock()
        self.reader_task = asyncio.create_task(self.read())

    async def send(self, message):
        line = json.dumps({"jsonrpc": "2.0", **message}) + "\n"
        async with self.lock:
            self.writer.write(line.encode())
            await self.writer.drain()

    async def send_error(self, id, code, message):
        await self.send({"id": id, "error": {"code": code, "message": message}})

    async def request(self, method, params=None, timeout=5):
        self.counter += 1
        id = f"py-{self.counter}"
        future = asyncio.get_running_loop().create_future()
        self.pending[id] = future

        try:
            await self.send({"id": id, "method": method, "params": params or {}})
            return await asyncio.wait_for(future, timeout)
        finally:
            self.pending.pop(id, None)

    async def read(self):
        try:
            while line := await self.reader.readline():
                await self.receive(line)
        finally:
            for future in self.pending.values():
                if not future.done():
                    future.set_exception(ConnectionError("RPC connection closed"))

    async def receive(self, line):
        try:
            message = json.loads(line)
        except ValueError:
            await self.send_error(None, -32700, "Parse error")
            return

        if not self.is_valid(message):
            await self.send_error(None, -32600, "Invalid request")
            return

        if "method" in message:
            task = asyncio.create_task(self.handle_request(message))
            self.tasks.add(task)
            task.add_done_callback(self.tasks.discard)
        else:
            self.handle_response(message)

    def is_valid(self, message):
        if not isinstance(message, dict) or message.get("jsonrpc") != "2.0":
            return False

        id = message.get("id")
        if id is not None and type(id) not in (str, int, float):
            return False

        if "method" in message:
            return isinstance(message["method"], str)

        return "id" in message and ("result" in message) != ("error" in message)

    async def handle_request(self, message):
        try:
            handler = self.handlers.get(message["method"])
            if handler is None:
                raise RpcError(-32601, "Method not found")

            result = await handler(message.get("params", {}))
            if "id" in message:
                await self.send({"id": message["id"], "result": result})
        except Exception as error:
            if "id" in message:
                code = getattr(error, "code", -32603)
                await self.send_error(message["id"], code, str(error))

    def handle_response(self, message):
        future = self.pending.get(message["id"])
        if future is None or future.done():
            return

        if "result" in message:
            future.set_result(message["result"])
            return

        error = message["error"]
        if isinstance(error, dict):
            future.set_exception(RpcError(error.get("code", -32603), error.get("message", "Invalid error")))
        else:
            future.set_exception(RpcError(-32600, "Invalid error"))

    async def close(self):
        self.writer.close()
        await self.reader_task

        for task in list(self.tasks):
            task.cancel()
        await asyncio.gather(*self.tasks, return_exceptions=True)


async def stop_runtime(process, peer):
    try:
        await peer.request("system.shutdown")
    except ConnectionError:
        pass

    try:
        await asyncio.wait_for(process.wait(), 5)
    finally:
        if process.returncode is None:
            process.kill()
            await process.wait()
        await peer.close()


@asynccontextmanager
async def start_runtime():
    process = await asyncio.create_subprocess_exec(
        "node", str(ROOT / "runtime/src/index.js"),
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        limit=16 * 1024 * 1024,
        start_new_session=True,
    )
    peer = Peer(process.stdout, process.stdin)

    try:
        yield peer
    finally:
        await stop_runtime(process, peer)

    if process.returncode != 0:
        raise RuntimeError(f"Runtime exited with {process.returncode}")
