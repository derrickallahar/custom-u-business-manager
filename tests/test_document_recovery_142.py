import copy,json,sqlite3,tempfile,unittest
from pathlib import Path
from recover_workspace import validate,restore
from workspace_codec import encrypt
from document_change_rules import validate_document_changes,original_quote
F=json.loads(Path('/tmp/documents142_cases.json').read_text())
def snapshot():
    s=copy.deepcopy(F['snapshot']);records=s.pop('crmRecords');profile=s.pop('profileRecord');exported='2026-12-31T00:00:00+00:00'
    crm={'format':'custom-u-crm-snapshot-094','schema_release':'093','source_project':'ldzugsrflgrlxmntbqtc','exported_at':exported,'records':records,'audit':[{'id':n+1,'record_id':r['id'],'actor_id':F['admin'],'happened_at':r['updated_at'],'before_record':None,'after_record':r} for n,r in enumerate(records)]}
    return {**s,'profile':profile,'crm':crm,'format':'custom-u-workspace-snapshot-100','source_project':'ldzugsrflgrlxmntbqtc','exported_at':exported}
class Recovery(unittest.TestCase):
    def test_full_replay_and_original_quote(self):
        s=snapshot();validate(s)
        self.assertEqual(original_quote(F['invoice']['quote_snapshot']),F['sourceInvoice']['quote_snapshot'])
    def test_metadata_and_history_cannot_be_removed_or_changed(self):
        for mutation in [lambda s:s.pop('document_actions_142'),lambda s:s['document_actions_142'].clear(),lambda s:s['document_actions_142'][0].update(reason='Falsified reason'),lambda s:s['document_actions_142'][0].update(action='restore'),lambda s:s['document_actions_142'][0].update(actor_id='10000000-0000-4000-8000-000000000001')]:
            s=snapshot();mutation(s)
            with self.assertRaises(ValueError):validate(s)
        s=snapshot();i=next(i for i in s['invoices'] if 'original_quote_party' in i['quote_snapshot']);i['quote_snapshot']['original_quote_party']['customer_id']=F['second']
        with self.assertRaises(ValueError):validate(s)
    def test_encrypted_recovery_retains_deletions_and_reasons(self):
        s=snapshot();password='Fixture password for recovery'
        with tempfile.TemporaryDirectory() as folder:
            result=restore(encrypt(json.dumps(s).encode(),password),password,Path(folder))
            restored=result[0] if isinstance(result,tuple) else result
            db=sqlite3.connect(restored/'recovered_crm.sqlite')
            actions=json.loads(db.execute('select record_json from document_actions_backup').fetchone()[0]);self.assertEqual(actions,s['document_actions_142'])
            row=db.execute('select record_json from quotes where id=?',(F['deleted']['id'],)).fetchone();self.assertEqual(json.loads(row[0])['status'],'deleted');db.close()
if __name__=='__main__':unittest.main()
