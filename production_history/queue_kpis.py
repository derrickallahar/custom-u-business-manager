"""Shared production clock and report evidence. Only live queue facts enter reviews."""
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo


NASSAU = ZoneInfo("America/Nassau")
PROOF_HOURS = {"simple": 4, "moderate": 8, "complex": 16}


def _instant(value):
    if isinstance(value, str):
        value = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if not isinstance(value, datetime) or value.utcoffset() is None:
        raise ValueError("A timestamp with a time zone is required")
    return value.astimezone(timezone.utc)


def _date(value):
    if isinstance(value, str):
        return date.fromisoformat(value)
    if not isinstance(value, date) or isinstance(value, datetime):
        raise ValueError("A local calendar date is required")
    return value


def proof_due(ready_at, complexity, closures=(), *, pauses=()):
    """Return the local deadline, with closure dates and approved hold intervals.

    Time accrues on Nassau weekdays from 09:00 to 17:00. A deadline can land
    exactly at closing or at the start of a pause. Overlapping intervals do
    not pause the clock twice. Inputs must come from the approved calendar.
    """
    if complexity not in PROOF_HOURS:
        raise ValueError("Unknown proof complexity")
    remaining = timedelta(hours=PROOF_HOURS[complexity])
    cursor = _instant(ready_at)
    closed = {_date(day) for day in closures}
    holds = sorted((_instant(start), _instant(end)) for start, end in pauses)
    if any(stop <= start for start, stop in holds):
        raise ValueError("Invalid hold interval")
    i = 0
    while True:
        day = cursor.astimezone(NASSAU).date()
        opening = datetime.combine(day, time(9), NASSAU).astimezone(timezone.utc)
        closing = datetime.combine(day, time(17), NASSAU).astimezone(timezone.utc)
        if day.weekday() >= 5 or day in closed or cursor >= closing:
            cursor = datetime.combine(day + timedelta(days=1), time(9), NASSAU).astimezone(timezone.utc)
            continue
        cursor = max(cursor, opening)
        while i < len(holds) and holds[i][1] <= cursor:
            i += 1
        if i < len(holds) and holds[i][0] <= cursor:
            cursor = holds[i][1]
            continue
        boundary = min(closing, holds[i][0]) if i < len(holds) else closing
        if cursor + remaining <= boundary:
            return (cursor + remaining).astimezone(NASSAU).isoformat()
        remaining -= boundary - cursor
        cursor = boundary


def rating(score):
    for threshold, label in ((95, "Outstanding"), (90, "Very good"), (85, "Meets expectations"),
                             (75, "Improvement required"), (0, "Unsatisfactory")):
        if score >= threshold:
            return label


KEYS = {
    'monthly': {'priority':'queue', 'handoff':'production', 'proof':'proof', 'notes':'notes', 'quality':'checks'},
    'weekly': {'order_check':'checks'},
}


def queue_counts(report, now, facts):
    """Attribute starts and inspections by event, timed obligations by local deadline.

    No penalty for future deadlines or checks still awaiting a decision. A review
    can cover more work than the queue, so show the baseline alongside any edits.
    """
    keys = KEYS[report['lane']]
    counts = {}
    for row in facts['data']:
        key = keys.get(row['metric'])
        if not key:
            continue
        due = _instant(row['due_at'])
        met = row['met']
        if key == 'proof':
            due = _instant(proof_due(row['ready_at'], row['complexity'], facts.get('closures', []),
                                     pauses=row.get('pauses', [])))
            met = int(bool(row.get('finished_at')) and _instant(row['finished_at']) <= due)
        day = due.astimezone(NASSAU).date().isoformat()
        if not report['starts'] <= day <= report['ends'] or due > _instant(now):
            continue
        entry = counts.setdefault(key, dict(passed=0, eligible=0, pending=0, exceptions=[]))
        if met is None:
            entry['pending'] += 1
        else:
            entry['passed'] += met
            entry['eligible'] += 1
        if not met and len(entry['exceptions']) < 20:
            entry['exceptions'].append(dict(ref=row['ref'], pending=met is None, at=due.isoformat()))
    return counts
