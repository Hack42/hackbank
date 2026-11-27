from datetime import datetime
import json
from unittest.mock import Mock

from pytest import approx

from plugins.product_sales import product_sales, read_product_sales


def checkout(stamp, transaction, product, count=1, direction="LOSE"):
    return (
        f"{stamp} CHECKOUT {transaction} private-account {count} * 2.00 "
        f"{direction} EUR {count * 2:.2f} # {product}\n"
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
