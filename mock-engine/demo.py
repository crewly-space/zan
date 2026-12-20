import asyncio
from rpc import ROOT

FINISHED = ("run.completed", "run.cancelled", "run.failed")

TEMPLATES = {
    "orchestrator": "Coordinate work.",
    "coder": "Implement code.",
    "tester": "Write tests.",
}


def log(name, text):
    print(f"[{name}] {text}", flush=True)


class Demo:
    def __init__(self, peer):
        self.peer = peer
        self.agents = {}
        self.tasks = {}
        self.runs = {}
        self.events = []

        peer.handlers["agent.event"] = self.on_event
        peer.handlers["task.delegate"] = self.on_delegate
        peer.handlers["permission.request"] = self.on_permission

    async def on_event(self, event):
        self.events.append(event)
        agent = event["agentId"]
        kind = event["type"]

        if kind == "message.delta":
            log(agent.upper(), event["data"]["text"])

        if kind in FINISHED:
            log(agent.upper(), kind)
            self.runs[(agent, event["runId"])].set_result(kind)

    async def on_delegate(self, params):
        log("ENGINE", "Delegation requested")
        task_id = f"task-{len(self.tasks) + 1}"
        self.tasks[task_id] = params
        return {"taskId": task_id, "accepted": True}

    async def on_permission(self, params):
        log("ENGINE", "Simulated permission request denied")
        return {"granted": False}

    async def spawn(self, agent, role, template):
        log("ENGINE", f"Spawning {agent}")
        self.agents[agent] = await self.peer.request("agent.spawn", {
            "agentId": agent,
            "role": role,
            "provider": "mock",
            "cwd": str(ROOT),
            "systemPrompt": TEMPLATES[template],
            "tools": ["task.delegate", "permission.request"],
            "permissions": {"read": True, "write": False, "shell": False},
        })

    async def send(self, agent, run, content):
        future = asyncio.get_running_loop().create_future()
        self.runs[(agent, run)] = future
        await self.peer.request("agent.send", {"agentId": agent, "runId": run, "content": content})
        return future

    async def wait(self, future, expected="run.completed"):
        actual = await asyncio.wait_for(future, 10)
        if actual != expected:
            raise RuntimeError(f"Expected {expected}, got {actual}")

    async def run(self):
        await self.peer.request("system.initialize", {"protocolVersion": "1.0", "maxConcurrentAgents": 4})
        log("ENGINE", "Runtime initialized")

        await self.spawn("orchestrator-1", "orchestrator", "orchestrator")
        plan = await self.send("orchestrator-1", "plan", "Implement authentication and write tests.")
        await self.wait(plan)
        assert self.tasks

        await self.spawn("worker-1", "worker", "coder")
        await self.spawn("worker-2", "worker", "tester")
        code = await self.send("worker-1", "code", "Implement authentication")
        tests = await self.send("worker-2", "test", "Write tests")
        await self.wait(code)
        await self.wait(tests)

        log("ENGINE", "Direct message to worker-1")
        review = await self.send("worker-1", "follow-up", "Review previous work [permission]")
        await self.wait(review)

        slow = await self.send("worker-1", "cancel", "[slow] Long run")
        await asyncio.sleep(0.1)
        await self.peer.request("agent.cancel", {"agentId": "worker-1", "runId": "cancel"})
        await self.wait(slow, "run.cancelled")

        failure = await self.send("worker-2", "failure", "[fail] Simulate failure")
        await self.wait(failure, "run.failed")
        
