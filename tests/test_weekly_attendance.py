"""Pure attendance regression for the weekly Time Clock report."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "production_history"))
from attendance_rules import attendance, weekly_attendance


def shift(person, day, scheduled, start, end, *, correct=None, manual=False, review=None):
    def at(value):
        return day + "T" + value + ":00-05:00" if value else None
    def pair(first, last):
        return {"in": at(first), "out": at(last)}
    data = {
        "day": day, "scheduled_start": at(scheduled),
        "intervals": [] if manual else [pair(start, end)],
        "state": "out" if end else "in", "time_policy": "weekends_1153",
        "correction": pair(correct, end) if correct else None,
    }
    if review:
        data["early_report"] = {
            "kind": "work", "intervals": [pair("08:45", "09:00")],
            "review": {"decision": review},
        }
    return {
        "kind": "shift", "employee_id": person, "data": data,
        "totals": attendance(data, "2026-12-08T14:00:00-05:00"),
    }


class WeeklyAttendanceTest(unittest.TestCase):
    def test_staff_scope_week_boundaries_and_corrected_weekend(self):
        records = [
            shift("staff", "2026-11-30", "09:00", "09:50", "17:00"),
            shift("staff", "2026-12-01", "09:00", "09:45", "17:45"),
            shift("staff", "2026-12-02", "08:30", "09:00", "17:00"),
            shift("staff", "2026-12-03", "09:00", "09:15", "17:00", correct="09:00"),
            shift("staff", "2026-12-05", "00:00", "10:00", "23:00", correct="10:00", manual=True),
            shift("other", "2026-12-04", "09:00", "09:20", "17:00"),
            shift("staff", "2026-12-08", "09:00", "09:15", None),
        ]
        self.assertEqual(weekly_attendance(records, "staff", False, "2026-12-01", "2026-12-08"), [
            {"employee_id": "staff", "week_start": "2026-12-07", "week_end": "2026-12-13",
             "worked_minutes": 285, "late_minutes": 15, "review": True},
            {"employee_id": "staff", "week_start": "2026-11-30", "week_end": "2026-12-06",
             "worked_minutes": 2220, "late_minutes": 75, "review": False},
        ])
        admin = weekly_attendance(records, "admin", True, "2026-12-01", "2026-12-08")
        self.assertEqual({row["employee_id"] for row in admin}, {"other", "staff"})

    def test_confirmed_report_and_zero_work(self):
        records = [
            shift("staff", "2026-12-01", "09:00", "09:05", "17:00", review="confirmed"),
            shift("staff", "2026-12-02", "09:00", "09:45", "09:45", correct="09:45"),
        ]
        row, = weekly_attendance(records, "staff", False, "2026-12-01", "2026-12-06")
        self.assertEqual((row["worked_minutes"], row["late_minutes"]), (490, 0))


if __name__ == "__main__":
    unittest.main()
