import unittest
from demo import Demo, FINISHED
from rpc import RpcError, start_runtime


class Integration(unittest.IsolatedAsyncioTestCase):
    async def test_full_demo(self):
        async with start_runtime() as peer:
            demo = Demo(peer)

            with self.assertRaises(RpcError) as error:
                await peer.request("system.initialize", {"protocolVersion": "bad"})
            self.assertEqual(error.exception.code, -32000)

            await demo.run()
            self.assertEqual(len(demo.agents), 3)
            self.assertEqual(len(demo.tasks), 1)

            for agent, run in demo.runs:
                finished = 0
                for event in demo.events:
                    if event["agentId"] == agent and event["runId"] == run and event["type"] in FINISHED:
                        finished += 1
                self.assertEqual(finished, 1)

            texts = [event["data"].get("text", "") for event in demo.events]
            self.assertIn("Session turn 2", "".join(texts))


if __name__ == "__main__":
    unittest.main()
