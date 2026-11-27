"""Read-only quantity report from completed checkouts."""

from calendar import monthrange
from collections import defaultdict
from datetime import datetime, timedelta
from decimal import Decimal, InvalidOperation
import json
from pathlib import Path
import re

from purchase_history import CHECKOUT

UNDO = re.compile(r"Undo (\d+)")
NON_PRODUCTS = {"Deposit", "Declaratie", "Withdrawal or unlisted product"}
NON_PRODUCT_PREFIXES = ("Give to ", "Taken by ", "Pfand ")
RATE_MONTH_DAYS = 30
REPORT_MONTHS = 36
CHART_TOPIC = "product_sales_chart"
GRAPH_TOPIC = "product_graph"
TIMELINE_TOPIC = "purchase_timeline"
GRAPH_PERIODS = {"30d": (30, 0), "90d": (90, 0), "1y": (0, 12), "3y": (0, 36)}
LOG_PATH = "data/revbank.log"


def months_ago(now, months):
    year, month = divmod(now.year * 12 + now.month - 1 - months, 12)
    month += 1
    return now.replace(
        year=year, month=month, day=min(now.day, monthrange(year, month)[1])
    )


def read_sales(path, now, earliest, product=None, buyer=None):
    """Read sale lines that remain after processing the log's reversals."""
    oldest = earliest.strftime("%Y-%m-%d_%H:%M:%S")
    sales = defaultdict(list)

    with Path(path).open(encoding="utf-8", errors="replace") as source:
        for line in source:
            if line[:19] < oldest or not line.endswith("\n"):
                continue
            match = CHECKOUT.match(line)
            if not match:
                continue
            (
                stamp,
                transaction,
                account,
                count,
                _,
                direction,
                revenue,
                description,
            ) = match.groups()
            if len(stamp) != 19:
                continue
            reversal = UNDO.fullmatch(description)
            if not reversal:
                if product is not None and description != product:
                    continue
                if buyer is not None and account != buyer:
                    continue
            try:
                date = datetime.fromisoformat(stamp.replace("_", "T"))
                quantity = int(count)
            except ValueError:
                continue
            if not earliest <= date <= now:
                continue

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
                sales[transaction].append(
                    (description, quantity, date, revenue, account)
                )
    return sales.values()


def read_product_sales(path, now):
    """Group the units by description, the product identifier in the legacy log."""
    month, quarter, year, three_years = (
        months_ago(now, months) for months in (1, 3, 12, REPORT_MONTHS)
    )

    totals = defaultdict(
        lambda: {"month": 0, "quarter": 0, "year": 0, "three_years": 0}
    )
    sale_days = defaultdict(set)
    for rows in read_sales(path, now, three_years):
        for description, quantity, date, _revenue, _account in rows:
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


def read_product_chart(path, now, product):
    earliest = months_ago(now, REPORT_MONTHS)
    monthly = defaultdict(lambda: {"units": 0, "revenue_cents": 0})
    buyers = defaultdict(set)
    for rows in read_sales(path, now, earliest, product):
        for _, quantity, date, revenue, account in rows:
            month = date.strftime("%Y-%m")
            totals = monthly[month]
            totals["units"] += quantity
            buyers[month].add(account)
            try:
                totals["revenue_cents"] += int(Decimal(revenue) * 100)
            except InvalidOperation:
                continue

    if not monthly:
        return []
    first = min(monthly)
    return [
        {"month": month, **monthly[month], "buying_accounts": len(buyers[month])}
        for offset in range(REPORT_MONTHS, -1, -1)
        if (month := months_ago(now, offset).strftime("%Y-%m")) >= first
    ]


def graph_period_start(now, period):
    days, months = GRAPH_PERIODS[period]
    return now - timedelta(days=days) if days else months_ago(now, months)


def read_product_graph(path, now, earliest):
    connections = defaultdict(int)
    for rows in read_sales(path, now, earliest):
        for product, quantity, _, _, account in rows:
            connections[account, product] += quantity
    return [
        {"account": account, "product": product, "units": units}
        for (account, product), units in sorted(connections.items())
    ]


def read_purchase_timeline(path, now, earliest, buyer):
    days = defaultdict(lambda: defaultdict(int))
    latest = {}
    for rows in read_sales(path, now, earliest, buyer=buyer):
        for product, quantity, date, _, _ in rows:
            days[product][date.date().isoformat()] += quantity
            latest[product] = max(latest.get(product, date), date)
    ordered = sorted(days, key=str.casefold)
    ordered.sort(key=latest.__getitem__, reverse=True)
    return [
        {"product": product, "days": sorted(days[product].items())}
        for product in ordered
    ]


def parse_view_request(payload):
    try:
        query = json.loads(payload)
    except (UnicodeDecodeError, ValueError):
        return None
    if not isinstance(query, dict):
        return None
    request = query.get("request")
    if not isinstance(request, str) or not re.fullmatch(
        r"[A-Za-z0-9_-]{1,80}", request
    ):
        return None
    return query


class product_sales:
    def __init__(self, SID, master):
        self.master = master

    def help(self):
        return {"productsales": "Product sales", "productgraph": "Product graph"}

    def startup(self):
        pass

    def chart(self, payload):
        query = parse_view_request(payload)
        if query is None:
            return
        product = query.get("product")
        if not isinstance(product, str) or not product or len(product) > 1024:
            return
        now = datetime.now()
        try:
            rows = read_product_chart(LOG_PATH, now, product)
        except OSError:
            rows = None
        self.master.send_message(
            False,
            CHART_TOPIC,
            json.dumps(
                {"request": query["request"], "as_of": now.isoformat(), "rows": rows}
            ),
        )

    def graph(self, payload):
        query = parse_view_request(payload)
        if query is None:
            return
        period = query.get("period")
        if not isinstance(period, str) or period not in GRAPH_PERIODS:
            return
        now = datetime.now()
        earliest = graph_period_start(now, period)
        try:
            links = read_product_graph(LOG_PATH, now, earliest)
        except OSError:
            links = None
        # The graph includes individual purchase connections. Publish it on demand.
        self.master.send_message(
            False,
            GRAPH_TOPIC,
            json.dumps(
                {
                    "request": query["request"],
                    "period": period,
                    "from": earliest.date().isoformat(),
                    "through": now.date().isoformat(),
                    "links": links,
                }
            ),
        )

    def timeline(self, payload):
        query = parse_view_request(payload)
        if query is None:
            return
        buyer = query.get("user")
        if not isinstance(buyer, str) or not buyer:
            return
        period = query.get("period", "1y")
        if not isinstance(period, str) or period not in GRAPH_PERIODS:
            return
        now = datetime.now()
        earliest = graph_period_start(now, period).replace(
            hour=0, minute=0, second=0, microsecond=0
        )
        rows = None
        if (
            buyer in self.master.accounts.members
            and buyer in self.master.accounts.accounts
        ):
            try:
                rows = read_purchase_timeline(LOG_PATH, now, earliest, buyer)
            except OSError:
                pass
        self.master.send_message(
            False,
            TIMELINE_TOPIC,
            json.dumps(
                {
                    "request": query["request"],
                    "period": period,
                    "from": earliest.date().isoformat(),
                    "through": now.date().isoformat(),
                    "rows": rows,
                }
            ),
        )

    def input(self, text):
        if text == "productgraph":
            self.master.send_message(
                False, "buttons", json.dumps({"special": "product_graph"})
            )
            return True
        if text != "productsales":
            return None
        now = datetime.now()
        try:
            rows = read_product_sales(LOG_PATH, now)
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
