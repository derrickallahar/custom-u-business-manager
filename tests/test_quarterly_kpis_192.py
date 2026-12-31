"""Quarterly review calculations using synthetic reports and module assignments."""
import json
import sys
import unittest
from copy import deepcopy
from pathlib import Path
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'production_history'))
from staff_reporting import local, score


BASE = json.loads(next((ROOT / 'supabase/migrations').glob('*reporting_actions_184.sql'))
                  .read_text(encoding='utf-8').split('$json$')[1])
NEW = deepcopy(BASE)
CONTROLS = ('cash_balance', 'terminal_settlement', 'weekly_reconciliation')
for rule in NEW['weekly']['measures']:
    rule['weight'] = rule['weight'] * 85 / 100
for key in CONTROLS:
    NEW['weekly']['measures'].append(dict(key=key, label=key, weight=5, target=100))

OFFICE, PRODUCTION = str(uuid4()), str(uuid4())
AFTER = '2027-04-05T12:00:00-04:00'


def report(person=OFFICE, passed=10, eligible=10, **changes):
    lane = 'weekly' if person == OFFICE else 'monthly'
    due = '2027-01-29T17:00:00-05:00'
    row = dict(employee_id=person, lane=lane, cadence='monthly', starts='2027-01-01',
               ends='2027-01-31', due_at=due, first_submitted_at=due, waived=False,
               half_until='2027-02-01T17:00:00-05:00', state='acknowledged')
    row.update(changes)
    rubric = BASE if row['starts'] < '2027-01-01' else NEW
    row['evidence'] = {r['key']: dict(passed=passed, eligible=eligible)
                       for r in rubric[lane]['measures']}
    return row


def module(due, completed=None, person=OFFICE, title='Practice'):
    return dict(employee_id=person, title=title, due_date=due, completed_at=completed)


def results(rows, modules=(), now=AFTER):
    return {(s['employee_id'], s['quarter']): s
            for s in score(rows, BASE, local(now), training=modules, definitions_192=NEW)}


class QuarterlyReview(unittest.TestCase):
    def test_required_training_by_nassau_deadline_and_employee(self):
        rows = [report(passed=8), report(PRODUCTION)]
        modules = [
            module('2027-01-03', '2027-01-04T04:59:59Z'),
            module('2027-01-04', '2027-01-05T05:00:00Z'),
            module('2027-03-31', '2027-04-01T03:59:59Z'),
            module('2027-03-21'),
            module(None),
            module('2027-04-01'),
            module('2027-01-03', person=PRODUCTION, title='Separate course'),
        ]
        q = results(rows, modules)
        office = q[OFFICE, '2027 Q1']
        training = office['training']
        self.assertEqual([training[k] for k in ('due', 'on_time', 'late', 'missed', 'points')],
                         [4, 2, 1, 1, 5])
        self.assertEqual(len(training['items']), 4)
        self.assertTrue(all(i['title'] == 'Practice' for i in training['items']))
        self.assertEqual((office['role_max'], office['role_points'], office['report_points'],
                          office['total']), (85, 68, 5, 78))
        production = q[PRODUCTION, '2027 Q1']
        self.assertEqual(production['training']['missed'], 1)
        self.assertEqual(production['total'], 90)
        self.assertEqual(len(production['measures']), len(BASE['monthly']['measures']))

    def test_today_and_early_completion_wait_until_due_day_closes(self):
        modules = [module('2027-02-10'), module('2027-02-11', '2027-02-09T18:00:00Z')]
        def at(now):
            return results([report(passed=8)], modules, now)[OFFICE, '2027 Q1']
        before = at('2027-02-11T04:59:59Z')
        self.assertEqual(before['training']['pending'], 2)
        self.assertIsNone(before['training']['points'])
        self.assertEqual((before['role_max'], before['total']), (95, 81))
        midnight = at('2027-02-11T05:00:00Z')
        self.assertEqual((midnight['training']['due'], midnight['training']['points'],
                          midnight['total']), (1, 0, 73))
        self.assertEqual(at('2027-02-12T05:00:00Z')['total'], 78)

    def test_finance_controls_and_overlapping_week(self):
        month = report()
        # One missed control costs 5% of the role component, not 5 overall points.
        month['evidence'][CONTROLS[0]] = dict(passed=0, eligible=1)
        week = report(passed=0, cadence='weekly', starts='2027-01-04', ends='2027-01-10',
                      due_at='2027-01-11T10:00:00-05:00', half_until='2027-01-12T10:00:00-05:00',
                      first_submitted_at='2027-01-12T10:00:00-05:00')
        modules = [module('2027-01-25', '2027-01-25T20:00:00Z')]
        q = results([week, month], modules)[OFFICE, '2027 Q1']
        measures = {m['key']: m for m in q['measures']}
        self.assertEqual(measures['expenses']['weight'], 4.25)
        self.assertEqual([measures[k]['weight'] for k in CONTROLS], [5, 5, 5])
        self.assertEqual(measures[CONTROLS[0]]['eligible'], 1)
        self.assertEqual((q['role_score'], q['role_points']), (95, 80.75))
        self.assertEqual((q['due'], q['report_points'], q['total']), (2, 3.75, 94.5))
        for key in CONTROLS:
            month['evidence'][key] = dict(passed=0, eligible=1)
        self.assertEqual(results([month], modules)[OFFICE, '2027 Q1']['role_score'], 85)
        for key in CONTROLS:
            month['evidence'][key] = dict(passed=0, eligible=0)
        self.assertEqual(results([month], modules)[OFFICE, '2027 Q1']['total'], 100)
        month['evidence']['expenses'] = dict(passed=0, eligible=1)
        self.assertEqual(results([month], modules)[OFFICE, '2027 Q1']['role_score'], 95)

    def test_missed_and_waived_report_deadlines(self):
        week = report(cadence='weekly', starts='2027-01-04', ends='2027-01-10',
                      due_at='2027-01-11T10:00:00-05:00', half_until='2027-01-12T10:00:00-05:00',
                      first_submitted_at=None, state='draft')
        q = results([report(), week])[OFFICE, '2027 Q1']
        self.assertEqual((q['missed'], q['report_points'], q['total']), (1, 2.5, 97.5))
        self.assertTrue(q['provisional'])
        week['waived'] = True
        q = results([report(), week])[OFFICE, '2027 Q1']
        self.assertEqual((q['due'], q['report_points'], q['total']), (1, 5, 100))
        self.assertFalse(q['provisional'])

    def test_report_credit_and_role_cases_fall_in_different_quarters(self):
        extended = report(passed=8, starts='2027-03-01', ends='2027-03-31',
                          due_at='2027-04-01T17:00:00-04:00', half_until='2027-04-02T17:00:00-04:00',
                          first_submitted_at='2027-04-01T17:00:01-04:00')
        q = results([extended], [module('2027-03-31')])
        self.assertEqual(q[OFFICE, '2027 Q1']['role_max'], 90)
        self.assertEqual(q[OFFICE, '2027 Q1']['total'], 72)
        self.assertEqual(q[OFFICE, '2027 Q2']['report_points'], 2.5)
        self.assertIsNone(q[OFFICE, '2027 Q2']['total'])
        self.assertEqual(results([extended])[OFFICE, '2027 Q1']['total'], 80)
        empty = results([report(passed=0, eligible=0)], [module('2027-03-31')])
        self.assertIsNone(empty[OFFICE, '2027 Q1']['total'])

    def test_december_keeps_original_rubric_and_score(self):
        old = report(passed=8, starts='2026-12-01', ends='2026-12-31',
                     due_at='2026-12-31T17:00:00-05:00', half_until='2027-01-04T17:00:00-05:00',
                     first_submitted_at='2026-12-31T17:00:00-05:00')
        q = results([old, report()], [module('2026-12-30'), module('2027-01-03')])
        previous = q[OFFICE, '2026 Q4']
        self.assertEqual(previous['total'], 81)
        self.assertNotIn('training', previous)
        self.assertEqual(len(previous['measures']), len(BASE['weekly']['measures']))
        self.assertEqual(q[OFFICE, '2027 Q1']['total'], 90)


if __name__ == '__main__':
    unittest.main()
