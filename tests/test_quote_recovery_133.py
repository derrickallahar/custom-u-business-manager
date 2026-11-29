import json,sqlite3,tempfile,unittest
from pathlib import Path
from test_document_recovery_131 import snapshot
from recover_workspace import restore,validate
from workspace_codec import encrypt
class ResponseRecovery(unittest.TestCase):
    def test_encrypted_restore_keeps_assignments_and_prior_documents(self):
        s=snapshot();fixture=json.loads(Path('/tmp/quote133_cases.json').read_text())['extension']
        s['quote_responses']={k:fixture[k] if k in ('managers','manager_audit') else [] for k in ('managers','manager_audit','responses','notifications','mail')}
        validate(s)
        with tempfile.TemporaryDirectory() as d:
            folder,report=restore(encrypt(json.dumps(s).encode(),'long-fixture-password-133'),'long-fixture-password-133',Path(d))
            with sqlite3.connect(folder/'recovered_crm.sqlite') as db:
                self.assertEqual(json.loads(db.execute('select record_json from quote_response_backup').fetchone()[0]),s['quote_responses'])
if __name__=='__main__':unittest.main()
