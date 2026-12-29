"""Separate later balances, using only fictional records."""
import base64, copy, sys, unittest, uuid
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'production_history'))
from opening_rules import make_plan, digest, validate_opening
from legacy_rules import validate_legacy, view
from statement_rules import build

def uid():
    return str(uuid.uuid4())

class SeparateImport(unittest.TestCase):
    def setUp(self):
        actor=uid()
        customer=dict(id=uid(),version=1,name='Example Client',active=True)
        def batch(number,day,stamp):
            source='IN#,Customer,Invoice Date,Due Date,Invoice Total,Payments,Credit,Balance,Status\n'+number+',Example Client,'+day+','+day+',20.00,5.00,0,15.00,open\n'
            plan,report=make_plan(base64.b64encode(source.encode()).decode(),day,'Example.csv',
                dict(currency='BSD',all_unpaid=True,unapplied_review='none_confirmed'),[customer],{})
            return dict(plan,id=uid(),created_at=stamp,created_by=actor,plan_sha256=digest(plan))
        first=batch('700','2025-01-01','2025-01-01T11:00:00-05:00')
        later=batch('701','2025-01-13','2025-01-13T14:00:00-05:00')
        book=dict(id=uid(),mode='live',as_of=first['as_of'],source_id=first['id'],plan_sha256=first['plan_sha256'],
                  created_at=first['created_at'],created_by=actor,review_note='First verified export')
        entries=[dict(x['rows'][0],id=uid(),book_id=book['id'],mode='live') for x in (first,later)]
        entries[1]['supplement']=later
        self.state=dict(mode='live',source=first,entries=entries,events=[],book=book)
        self.who=customer['id']
        def audit(i,item):
            return dict(id=i,actor_id=actor,happened_at=item['created_at'],record_snapshot=item)
        self.backup=dict(legacy_books=[book],legacy_entries=entries,legacy_events=[],
            legacy_audit=[dict(audit(i,x),kind='import',record_id=x['id']) for i,x in enumerate([book,later],1)],
            opening_batches=[first,later],opening_audit=[dict(audit(i,x),batch_id=x['id'],record_snapshot={k:v for k,v in x.items() if k!='csv_base64'}) for i,x in enumerate([first,later],1)],
            crm=dict(records=[dict(customer,kind='customer')]))
    def test_recovery_and_statement(self):
        validate_opening(self.backup)
        validate_legacy(self.backup)
        self.assertEqual(view(self.state)['totals']['remaining_cents'],3000)
        raw=dict(format='custom-u-statements-111',test_mode=False,legacy=self.state,
             customer_id=self.who,customer={'name':'Example Client'},invoices=[],activity=[],
             generated_at='2025-01-15T12:00:00-05:00',as_of='2025-01-15',seller={})
        statement=build(raw,False)
        self.assertEqual([r['effective_date'] for r in statement['activity']],['2025-01-01','2025-01-13'])
        self.assertEqual(statement['totals']['balance_cents'],3000)
    def test_detect_changed_duplicate_or_missing(self):
        for key in ('balance_cents','number','customer_id'):
            state=copy.deepcopy(self.state)
            state['entries'][1][key]=dict(number='700',customer_id=uid(),balance_cents=500)[key]
            with self.assertRaises(ValueError):view(state)
        self.backup['legacy_audit'].pop()
        with self.assertRaises(ValueError):validate_legacy(self.backup)
        self.state['entries'].pop(0)
        with self.assertRaises(ValueError):view(self.state)
if __name__=='__main__':
    unittest.main()
