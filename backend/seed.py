"""Run `cd /app/backend && python seed.py` to load demo data (skips if facilities already exist)."""

import asyncio

from lib.db import ensure_indexes
from lib.seed_data import seed


async def main():
    await ensure_indexes()
    print("seeded" if await seed() else "already seeded")


if __name__ == "__main__":
    asyncio.run(main())
