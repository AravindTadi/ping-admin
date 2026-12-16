"""Places one order through the backend's real services, as the WhatsApp ordering flow does:
customer -> conversation -> cart -> place_order_from_cart. Prints the order as JSON.

Run from the backend repository root with the integration environment:

    python /path/to/place_order.py '{"customer_name": "Jordan", "wa_id": "15125550123",
        "lines": [{"item_ref": "B02", "quantity": 2, "options": ["Bacon"], "special_instructions": "No pickles"}],
        "notes": "Call on arrival", "slug": "maple-street-grill"}'

With "stage": "cart" it stops after filling the cart (the customer is mid-order). A later call with
the same wa_id and "lines": [] places whatever is in that cart. A refusal from the ordering rules
(sold out, closed, a cart that no longer prices) is printed as ORDER_ERROR and exits with 2.
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
from datetime import datetime, time
from typing import Any

sys.path.insert(0, os.getcwd())  # the backend repository root

from sqlalchemy import select  # noqa: E402

from app.config import get_settings  # noqa: E402
from app.db import session as db  # noqa: E402
from app.models import ChannelAccount, Restaurant  # noqa: E402
from app.services import cart as cart_service  # noqa: E402
from app.services import catalog, conversations, hours, orders  # noqa: E402


async def main(spec: dict[str, Any]) -> dict[str, Any]:
    if not get_settings().database_url.endswith("/restaurant_integration"):
        raise SystemExit("place_order.py only runs against the restaurant_integration database")
    db.init_engine(get_settings())
    try:
        async with db.get_sessionmaker()() as session:
            found = await session.scalar(select(Restaurant).where(Restaurant.slug == spec.get("slug", "maple-street-grill")))
            if found is None:
                raise SystemExit("restaurant not found")
            await db.set_tenant(session, found.tenant_id)
            restaurant = await catalog.get_restaurant(session, found.id)

            # Orders are only taken during opening hours. Outside them, place the order as of
            # noon today in the restaurant's time zone, so it still lands on today's board.
            now = None
            if not hours.can_take_orders(restaurant):
                local = hours.local_now(restaurant)
                now = datetime.combine(local.date(), time(12, 0), tzinfo=local.tzinfo)

            customer = await conversations.upsert_customer(
                session, restaurant.tenant_id, wa_id=spec["wa_id"], name=spec.get("customer_name")
            )
            account = await session.scalar(select(ChannelAccount).where(ChannelAccount.restaurant_id == restaurant.id))
            conversation = await conversations.get_or_open_conversation(
                session,
                tenant_id=restaurant.tenant_id,
                restaurant_id=restaurant.id,
                customer=customer,
                channel="whatsapp",
                channel_account_id=account.id if account else None,
            )
            cart = await cart_service.get_or_create_cart(session, conversation)
            for line in spec["lines"]:
                await cart_service.add_item(
                    session,
                    restaurant,
                    cart,
                    item_ref=line["item_ref"],
                    quantity=line.get("quantity", 1),
                    options=line.get("options"),
                    special_instructions=line.get("special_instructions"),
                )
            if spec.get("notes"):
                cart.notes = spec["notes"]
            if spec.get("stage") == "cart":
                # Leave the customer mid-order: the cart is saved and nothing is placed yet.
                await session.commit()
                return {"cart_lines": len(cart.items), "customer_phone": customer.phone_e164}
            cart_service.set_pickup(
                restaurant, cart, pickup_time=spec.get("pickup_time"), customer_name=spec.get("customer_name"), now=now
            )
            order = await orders.place_order_from_cart(session, restaurant, conversation, cart, now=now)
            out = {
                "id": str(order.id),
                "order_number": order.order_number,
                "status": str(order.status),
                "subtotal_minor": order.subtotal_minor,
                "tax_minor": order.tax_minor,
                "total_minor": order.total_minor,
                "customer_phone": customer.phone_e164,
                "placed_as_of": now.isoformat() if now else None,
            }
            await session.commit()
            return out
    finally:
        await db.dispose_engine()


if __name__ == "__main__":
    from app.services.errors import DomainError

    try:
        result = asyncio.run(main(json.loads(sys.argv[1])))
    except DomainError as exc:
        # What the ordering assistant would be told, e.g. ITEM_UNAVAILABLE or CART_INVALID.
        print("ORDER_ERROR " + json.dumps(exc.to_dict(), default=str))
        raise SystemExit(2) from exc
    print("ORDER_JSON " + json.dumps(result))
