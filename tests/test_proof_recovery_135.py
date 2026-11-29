import json,sqlite3,tempfile,unittest,copy
from pathlib import Path
from test_document_recovery_131 import snapshot
from recover_workspace import restore,validate
from workspace_codec import encrypt
class ProofRecovery(unittest.TestCase):
    def test_encrypted_restore_keeps_images_revisions_responses_and_emails(self):
        s=snapshot();s['digital_proofs']=json.loads(Path('/tmp/proof135_snapshot.json').read_text())['digital_proofs'];validate(s)
        with tempfile.TemporaryDirectory() as d:
            folder,report=restore(encrypt(json.dumps(s).encode(),'long-fixture-password-135'),'long-fixture-password-135',Path(d))
            with sqlite3.connect(folder/'recovered_crm.sqlite') as db:self.assertEqual(json.loads(db.execute('select record_json from digital_proof_backup').fetchone()[0]),s['digital_proofs'])
if __name__=='__main__':unittest.main()
