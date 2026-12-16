"""Creates or drops the integration database, the way the backend's tests/conftest.py does.

    python db_admin.py create|drop

Reads DATABASE_ADMIN_URL (the owner role) from the environment and connects through the
"postgres" maintenance database. Refuses any database whose name is not "restaurant_integration",
so a wrong environment can never drop real data.
"""

from __future__ import annotations

import asyncio
import os
import sys

from sqlalchemy import text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import create_async_engine

ALLOWED = "restaurant_integration"


async def main(action: str) -> None:
    url = make_url(os.environ["DATABASE_ADMIN_URL"])
    if url.database != ALLOWED:
        raise SystemExit(f"refusing to touch database {url.database!r}; only {ALLOWED!r} is allowed")
    maintenance = create_async_engine(url.set(database="postgres"), isolation_level="AUTOCOMMIT")
    async with maintenance.connect() as conn:
        await conn.execute(
            text("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = :d AND pid <> pg_backend_pid()"),
            {"d": url.database},
        )
        await conn.execute(text(f'DROP DATABASE IF EXISTS "{url.database}"'))
        if action == "create":
            await conn.execute(text(f'CREATE DATABASE "{url.database}"'))
    await maintenance.dispose()


if __name__ == "__main__":
    if len(sys.argv) != 2 or sys.argv[1] not in {"create", "drop"}:
        raise SystemExit("usage: db_admin.py create|drop")
    asyncio.run(main(sys.argv[1]))
