"""Read-only quantity report from completed checkouts."""

from calendar import monthrange
from collections import defaultdict
from datetime import datetime
import json
from pathlib import Path
import re

from purchase_history import CHECKOUT

UNDO = re.compile(r"Undo (\d+)")
NON_PRODUCTS = {"Deposit", "Declaratie", "Withdrawal or unlisted product"}
NON_PRODUCT_PREFIXES = ("Give to ", "Taken by ", "Pfand ")
RATE_MONTH_DAYS = 30


def months_ago(now, months):
    year, month = divmod(now.year * 12 + now.month - 1 - months, 12)
    month += 1
    return now.replace(
        year=year, month=month, day=min(now.day, monthrange(year, month)[1])
    )


def read_product_sales(path, now):
    """Group the units by description, the product identifier in the legacy log."""
    month, quarter, year, three_years = (
        months_ago(now, months) for months in (1, 3, 12, 36)
    )
    oldest = three_years.strftime("%Y-%m-%d_%H:%M:%S")
    sales = defaultdict(list)

    with Path(path).open(encoding="utf-8", errors="replace") as source:
        for line in source:
            if line[:19] < oldest or not line.endswith("\n"):
                continue
            match = CHECKOUT.match(line)
            if not match:
                continue
            stamp, transaction, _, count, _, direction, _, description = match.groups()
            if len(stamp) != 19:
                continue
            try:
                date = datetime.fromisoformat(stamp.replace("_", "T"))
                quantity = int(count)
            except ValueError:
                continue
            if not three_years <= date <= now:
                continue

            reversal = UNDO.fullmatch(description)
            if reversal:
                # Apply in log order: a reversal can reuse the original ID.
                sales.pop(reversal[1], None)
            elif (
                direction == "LOSE"
                and quantity > 0
                and description
                and description not in NON_PRODUCTS
                and not description.startswith(NON_PRODUCT_PREFIXES)
            ):
                sales[transaction].append((description, quantity, date))

    totals = defaultdict(
        lambda: {"month": 0, "quarter": 0, "year": 0, "three_years": 0}
    )
    sale_days = defaultdict(set)
    for rows in sales.values():
        for description, quantity, date in rows:
            counts = totals[description]
            sale_days[description].add(date.date())
            counts["three_years"] += quantity
            if date >= year:
                counts["year"] += quantity
            if date >= quarter:
                counts["quarter"] += quantity
            if date >= month:
                counts["month"] += quantity

    report = []
    for description, counts in totals.items():
        days = sorted(sale_days[description])
        active_days = 1
        for previous, current in zip(days, days[1:]):
            gap = (current - previous).days
            # A long gap starts a new run; count its first sale day only.
            active_days += gap if gap < RATE_MONTH_DAYS else 1
        rate_days = max(active_days, RATE_MONTH_DAYS)
        report.append(
            {
                "product": description,
                **counts,
                "sales_per_month": counts["three_years"] * RATE_MONTH_DAYS / rate_days,
                "last_sale": days[-1].isoformat(),
            }
        )

    return sorted(
        report,
        key=lambda row: (
            -row["month"],
            -row["quarter"],
            -row["year"],
            row["product"].casefold(),
        ),
    )


class product_sales:
    def __init__(self, SID, master):
        self.master = master

    def help(self):
        return {"productsales": "Product sales"}

    def startup(self):
        pass

    def input(self, text):
        if text != "productsales":
            return None
        now = datetime.now()
        try:
            rows = read_product_sales("data/revbank.log", now)
        except OSError:
            rows = None
        self.master.send_message(
            True,
            "buttons",
            json.dumps(
                {"special": "product_sales", "as_of": now.isoformat(), "rows": rows}
            ),
        )
        return True
