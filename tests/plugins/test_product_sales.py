from datetime import datetime, timedelta
import json
from types import SimpleNamespace
from unittest.mock import Mock

from pytest import approx, mark

from plugins.product_sales import (
    graph_period_start,
    product_sales,
    read_product_chart,
    read_product_graph,
    read_product_sales,
    read_purchase_timeline,
)


def checkout(
    stamp,
    transaction,
    product,
    count=1,
    direction="LOSE",
    price=2,
    account="private-account",
):
    return (
        f"{stamp} CHECKOUT {transaction} {account} {count} * {price:.2f} "
        f"{direction} EUR {count * price:.2f} # {product}\n"
    )


def test_rolling_periods_sum_units_and_sort_by_latest_month(tmp_path):
    log = tmp_path / "revbank.log"
    log.write_text(
        checkout("2023-05-31_11:59:59", 90, "Too old", 99)
        + checkout("2023-05-31_12:00:00", 91, "Lager", 40)
        + checkout("2024-08-12_12:00:00", 92, "Coffee", 8)
        + checkout("2025-05-31_11:59:59", 1, "Coffee", 4)
        + checkout("2025-05-31_12:00:00", 2, "Coffee", 20)
        + checkout("2026-02-28_12:00:00", 3, "Coffee", 10)
        + checkout("2026-04-30_11:59:59", 4, "Cola", 4)
        + checkout("2026-04-30_12:00:00", 5, "Club-Mate", 6)
        + checkout("2026-05-12_12:00:00", 6, "Coffee", 2)
        + checkout("2026-05-31_12:00:01", 7, "Future", 99),
        encoding="utf-8",
    )
    assert read_product_sales(log, datetime(2026, 5, 31, 12)) == [
        {
            "product": "Club-Mate",
            "month": 6,
            "quarter": 6,
            "year": 6,
            "three_years": 6,
            "sales_per_month": 6,
            "last_sale": "2026-04-30",
        },
        {
            "product": "Coffee",
            "month": 2,
            "quarter": 12,
            "year": 32,
            "three_years": 44,
            "sales_per_month": 44,
            "last_sale": "2026-05-12",
        },
        {
            "product": "Cola",
            "month": 0,
            "quarter": 4,
            "year": 4,
            "three_years": 4,
            "sales_per_month": 4,
            "last_sale": "2026-04-30",
        },
        {
            "product": "Lager",
            "month": 0,
            "quarter": 0,
            "year": 0,
            "three_years": 40,
            "sales_per_month": 40,
            "last_sale": "2023-05-31",
        },
    ]


def test_excludes_reversed_sales_and_non_product_lines(tmp_path):
    stamp = "2026-05-30_12:00:00"
    log = tmp_path / "revbank.log"
    log.write_text(
        checkout("2024-05-30_12:00:00", 90, "Lager", 30)
        + checkout(stamp, 91, "Undo 90", direction="GAIN")
        + checkout(stamp, 1, "Cola", 3)
        + checkout(stamp, 1, "Chips", 2)
        + checkout(stamp, 1, "Undo 1", direction="GAIN")
        + checkout(stamp, 1, "Cola", 2)  # Re-checkout after restore in the same second.
        + checkout(stamp, 2, "Pfand Cola", 2)
        + checkout(stamp, 3, "Give to private-account (reason)")
        + checkout(stamp, 4, "Taken by private-account (reason)")
        + checkout(stamp, 5, "Withdrawal or unlisted product")
        + checkout(stamp, 6, "Declaratie")
        + checkout(stamp, 7, "Deposit", direction="GAIN")
        + checkout(stamp, 8, "Cola", 0)
        + checkout("2026-05-31_11:00:00", 9, "Cola", 2)
        + checkout("2026-05-31_11:30:00", 10, "Undo 9", direction="GAIN")
        + checkout("2026-05-31_11:45:00", 11, "Partial", 2).rstrip("\n"),
        encoding="utf-8",
    )
    assert read_product_sales(log, datetime(2026, 5, 31, 12)) == [
        {
            "product": "Cola",
            "month": 2,
            "quarter": 2,
            "year": 2,
            "three_years": 2,
            "sales_per_month": 2,
            "last_sale": "2026-05-30",
        },
    ]


def test_monthly_rate_counts_short_gaps_and_skips_30_day_gaps(tmp_path):
    log = tmp_path / "revbank.log"
    log.write_text(
        checkout("2026-01-30_12:00:00", 2, "Juice", 20)
        + checkout("2026-01-01_12:00:00", 1, "Juice", 4)
        + checkout("2026-02-15_12:00:00", 3, "Juice", 100)
        + checkout("2026-03-01_12:00:00", 4, "Juice", 5)
        + checkout("2026-03-01_12:01:00", 5, "Juice", 4)
        + checkout("2026-03-11_12:00:00", 6, "Juice", 8)
        + checkout("2026-04-11_12:00:00", 7, "Juice", 7)
        + checkout("2026-04-12_12:00:00", 8, "Undo 3", direction="GAIN")
        + checkout("2026-02-15_12:10:00", 9, "Lemonade", 2),
        encoding="utf-8",
    )
    report = read_product_sales(log, datetime(2026, 5, 31))
    by_product = {row["product"]: row for row in report}
    # Jan 1–30, Mar 1–11 and Apr 11 contribute 42 days in total.
    assert by_product["Juice"]["three_years"] == 48
    assert by_product["Juice"]["sales_per_month"] == approx(48 * 30 / 42)
    assert by_product["Lemonade"]["sales_per_month"] == 2


def test_command_publishes_only_product_totals_and_handles_missing_history(
    tmp_path, monkeypatch
):
    monkeypatch.chdir(tmp_path)
    master = Mock()
    plugin = product_sales("test", master)
    assert plugin.input("unrelated") is None
    master.send_message.assert_not_called()

    assert plugin.input("productsales") is True
    retain, topic, payload = master.send_message.call_args.args
    assert retain and topic == "buttons"
    assert json.loads(payload)["rows"] is None

    log = tmp_path / "data" / "revbank.log"
    log.parent.mkdir()
    stamp = datetime.now().strftime("%Y-%m-%d_%H:%M:%S")
    log.write_text(checkout(stamp, 1, "Cola", 2), encoding="utf-8")
    assert plugin.input("productsales") is True
    payload = master.send_message.call_args.args[2]
    assert "private-account" not in payload
    result = json.loads(payload)
    assert result["special"] == "product_sales"
    assert result["rows"] == [
        {
            "product": "Cola",
            "month": 2,
            "quarter": 2,
            "year": 2,
            "three_years": 2,
            "sales_per_month": 2,
            "last_sale": stamp[:10],
        }
    ]


def test_chart_fills_months_with_distinct_buyers_and_recorded_revenue(tmp_path):
    log = tmp_path / "revbank.log"
    log.write_text(
        checkout("2023-05-13_12:00:00", 1, "Cola", 12)
        + checkout("2026-01-02_12:00:00", 2, "Cola", 2, price=1.25)
        + checkout("2026-01-03_12:00:00", 3, "Cola", 1, price=1.50)
        + checkout(
            "2026-01-03_12:01:00", 9, "Cola", 2, price=2.25, account="second-account"
        )
        + checkout("2026-02-03_12:00:00", 4, "Cola Zero", 2, price=1.5)
        + checkout(
            "2026-03-04_12:00:00",
            5,
            "Cola",
            91,
            price=1.75,
            account="voided-only-account",
        )
        + checkout("2026-03-06_12:00:00", 6, "Cola", 5, price=1.75)
        + checkout("2026-04-05_12:00:00", 7, "Undo 5", direction="GAIN")
        + checkout("2026-05-16_12:00:00", 8, "Cola", 10),
        encoding="utf-8",
    )
    assert read_product_chart(log, datetime(2026, 5, 15), "Cola") == [
        {"month": "2026-01", "units": 5, "revenue_cents": 850, "buying_accounts": 2},
        {"month": "2026-02", "units": 0, "revenue_cents": 0, "buying_accounts": 0},
        {"month": "2026-03", "units": 5, "revenue_cents": 875, "buying_accounts": 1},
        {"month": "2026-04", "units": 0, "revenue_cents": 0, "buying_accounts": 0},
        {"month": "2026-05", "units": 0, "revenue_cents": 0, "buying_accounts": 0},
    ]
    assert read_product_chart(log, datetime(2026, 5, 15), "Unknown") == []


def test_chart_request_returns_only_monthly_totals(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    master = Mock()
    plugin = product_sales("test", master)
    plugin.chart(b'{"request":"invalid/identifier","product":"Caf\xc3\xa9 & tea"}')
    plugin.chart(b"[]")
    master.send_message.assert_not_called()

    stamp = datetime.now().strftime("%Y-%m-%d_%H:%M:%S")
    log = tmp_path / "data" / "revbank.log"
    log.parent.mkdir()
    log.write_text(checkout(stamp, 20, "Café & tea", 4, price=1.55), encoding="utf-8")
    plugin.chart(json.dumps({"request": "chart-3", "product": "Café & tea"}).encode())
    retain, topic, payload = master.send_message.call_args.args
    assert not retain and topic == "product_sales_chart"
    assert "private-account" not in payload
    result = json.loads(payload)
    assert result["request"] == "chart-3"
    assert result["rows"] == [
        {"month": stamp[:7], "units": 4, "revenue_cents": 620, "buying_accounts": 1}
    ]


def test_graph_combines_recent_non_voided_purchases_by_buyer_and_product(tmp_path):
    log = tmp_path / "revbank.log"
    log.write_text(
        checkout("2026-08-29_11:59:59", 1, "Cola", 10, account="alice")
        + checkout("2026-08-29_12:00:00", 2, "Cola", 2, account="alice")
        + checkout("2026-09-10_12:00:00", 3, "Cola", 3, account="alice")
        + checkout("2026-10-10_12:00:00", 4, "Cola", 1, account="bob")
        + checkout("2026-10-11_12:00:00", 5, "Tea", 4, account="alice")
        + checkout("2026-10-12_12:00:00", 6, "Tea", 12, account="bob")
        + checkout("2026-10-13_12:00:00", 7, "Undo 6", direction="GAIN")
        + checkout("2026-11-11_12:00:00", 8, "Pfand Cola", account="bob")
        + checkout("2026-11-27_12:00:01", 9, "Cola", 1, account="bob"),
        encoding="utf-8",
    )
    now = datetime(2026, 11, 27, 12)
    assert read_product_graph(log, now, graph_period_start(now, "90d")) == [
        {"account": "alice", "product": "Cola", "units": 5},
        {"account": "alice", "product": "Tea", "units": 4},
        {"account": "bob", "product": "Cola", "units": 1},
    ]


@mark.parametrize(
    ("period", "start"),
    [
        ("30d", "2024-01-30"),
        ("90d", "2023-12-01"),
        ("1y", "2023-02-28"),
        ("3y", "2021-02-28"),
    ],
)
def test_graph_period_start(period, start):
    assert (
        graph_period_start(datetime(2024, 2, 29, 12), period).isoformat()
        == start + "T12:00:00"
    )


def test_graph_command_opens_view_and_requests_publish_nonretained_connections(
    tmp_path, monkeypatch
):
    monkeypatch.chdir(tmp_path)
    master = Mock()
    plugin = product_sales("test", master)
    log = tmp_path / "data" / "revbank.log"
    log.parent.mkdir()
    stamp = datetime.now().strftime("%Y-%m-%d_%H:%M:%S")
    log.write_text(checkout(stamp, 1, "Cola", 2, account="alice"), encoding="utf-8")

    assert plugin.help()["productgraph"] == "Product graph"
    assert plugin.input("productgraph") is True
    retain, topic, payload = master.send_message.call_args.args
    assert not retain and topic == "buttons"
    assert json.loads(payload) == {"special": "product_graph"}
    master.send_message.reset_mock()

    plugin.graph(b'{"request":"invalid/identifier","period":"90d"}')
    plugin.graph(b'{"request":"graph-2","period":"all"}')
    plugin.graph(b'{"request":"graph-3","period":[]}')
    master.send_message.assert_not_called()

    plugin.graph(b'{"request":"graph-4","period":"30d"}')
    retain, topic, payload = master.send_message.call_args.args
    assert not retain and topic == "product_graph"
    result = json.loads(payload)
    assert result["request"] == "graph-4"
    assert result["period"] == "30d"
    assert result["through"] == stamp[:10]
    assert result["links"] == [{"account": "alice", "product": "Cola", "units": 2}]


def test_timeline_sums_daily_quantities_and_sorts_by_most_recent_purchase(tmp_path):
    log = tmp_path / "revbank.log"
    log.write_text(
        checkout("2025-11-26_23:59:59", 1, "Too old", account="alice")
        + checkout("2025-11-27_00:00:00", 2, "Tea", 2, account="alice")
        + checkout("2026-04-01_10:00:00", 3, "Tea", 1, account="alice")
        + checkout("2026-04-01_19:00:00", 4, "Tea", 4, account="alice")
        + checkout("2026-11-26_09:00:00", 5, "Cola", 2, account="alice")
        + checkout("2026-11-26_10:00:00", 6, "Water", 1, account="alice")
        + checkout("2026-11-26_11:00:00", 7, "Juice", 6, account="alice")
        + checkout(
            "2026-11-26_12:00:00", 8, "Undo 7", direction="GAIN", account="admin"
        )
        + checkout("2026-11-27_09:00:00", 9, "Cola", 7, account="bob")
        + checkout("2026-11-27_10:00:00", 10, "Deposit", account="alice")
        + checkout("2026-11-27_12:00:01", 11, "Future", account="alice"),
        encoding="utf-8",
    )
    assert read_purchase_timeline(
        log, datetime(2026, 11, 27, 12), datetime(2025, 11, 27), "alice"
    ) == [
        {"product": "Water", "days": [("2026-11-26", 1)]},
        {"product": "Cola", "days": [("2026-11-26", 2)]},
        {"product": "Tea", "days": [("2025-11-27", 2), ("2026-04-01", 5)]},
    ]


def test_timeline_request_returns_one_members_nonretained_history(
    tmp_path, monkeypatch
):
    monkeypatch.chdir(tmp_path)
    master = Mock()
    master.accounts = SimpleNamespace(
        members=["alice"], accounts={"alice": {}, "bob": {}}
    )
    plugin = product_sales("test", master)
    stamp = datetime.now().strftime("%Y-%m-%d_%H:%M:%S")
    log = tmp_path / "data" / "revbank.log"
    log.parent.mkdir()
    log.write_text(
        checkout(stamp, 1, "Cola", 2, account="alice")
        + checkout(stamp, 2, "Juice", 3, account="bob"),
        encoding="utf-8",
    )
    plugin.timeline(b'{"request":"invalid/identifier","user":"alice"}')
    plugin.timeline(b'{"request":"timeline-1","user":"alice","period":"all"}')
    plugin.timeline(b'{"request":"timeline-1","user":"alice","period":[]}')
    master.send_message.assert_not_called()
    plugin.timeline(b'{"request":"timeline-1","user":"alice"}')
    retain, topic, payload = master.send_message.call_args.args
    assert not retain and topic == "purchase_timeline"
    result = json.loads(payload)
    assert result["request"] == "timeline-1"
    assert result["period"] == "1y"
    assert result["through"] == stamp[:10]
    assert result["rows"] == [{"product": "Cola", "days": [[stamp[:10], 2]]}]
    plugin.timeline(b'{"request":"timeline-2","user":"bob"}')
    assert json.loads(master.send_message.call_args.args[2])["rows"] is None


@mark.parametrize(
    ("period", "included"), [("30d", 1), ("90d", 2), ("1y", 3), ("3y", 4)]
)
def test_timeline_period_filters_purchases(tmp_path, monkeypatch, period, included):
    monkeypatch.chdir(tmp_path)
    master = Mock()
    master.accounts = SimpleNamespace(members=["alice"], accounts={"alice": {}})
    plugin = product_sales("test", master)
    now = datetime.now()
    dates = [
        (now - timedelta(days=age)).strftime("%Y-%m-%d_%H:%M:%S")
        for age in (10, 45, 180, 550, 1200)
    ]
    log = tmp_path / "data" / "revbank.log"
    log.parent.mkdir()
    log.write_text(
        "".join(
            checkout(stamp, index, "Cola", account="alice")
            for index, stamp in reversed(list(enumerate(dates, 1)))
        ),
        encoding="utf-8",
    )
    plugin.timeline(
        json.dumps(
            {"request": "timeline-1", "user": "alice", "period": period}
        ).encode()
    )
    result = json.loads(master.send_message.call_args.args[2])
    assert result["period"] == period
    assert result["from"] == graph_period_start(now, period).date().isoformat()
    assert result["rows"] == [
        {
            "product": "Cola",
            "days": [[stamp[:10], 1] for stamp in reversed(dates[:included])],
        }
    ]
