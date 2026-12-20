import asyncio
from demo import Demo
from rpc import start_runtime


async def main():
    async with start_runtime() as peer:
        await Demo(peer).run()
    print("[ENGINE] Shutdown complete")


if __name__ == "__main__":
    asyncio.run(main())
