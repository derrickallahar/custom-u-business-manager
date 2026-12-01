import copy,json,unittest
from pathlib import Path
from onboarding_rules import validate_onboarding,recovery_sql

class Backup(unittest.TestCase):
    def setUp(self):
        self.obj={'hr_people':[{'id':f'14300000-0000-4000-8000-{n:012}'} for n in range(10,16)],'onboarding_144':json.loads(Path('/tmp/onboarding144-backup.json').read_text())}
    def test_recovery_script_and_prior_backup_compatibility(self):
        validate_onboarding({});validate_onboarding(self.obj)
        Path('/tmp/onboarding144-recovery.sql').write_text(recovery_sql(self.obj))
    def test_modified_answer_and_removed_history_are_rejected(self):
        for field,value in [('answer','Altered'),('signed_off_by','14300000-0000-4000-8000-000000000013')]:
            x=copy.deepcopy(self.obj);x['onboarding_144']['tasks'][0][field]=value
            with self.subTest(field=field),self.assertRaises(ValueError):validate_onboarding(x)
        x=copy.deepcopy(self.obj);x['onboarding_144']['audit']=[a for a in x['onboarding_144']['audit'] if a['task_id']!=x['onboarding_144']['tasks'][0]['id']]
        with self.assertRaises(ValueError):validate_onboarding(x)
    def test_hr_download_contains_encrypted_onboarding(self):
        from production_app import create_app
        from workspace_codec import decrypt
        from unittest.mock import patch
        import os
        origin='https://onboarding.example.invalid';obj=self.obj
        class Provider:
            def login(self,*args):return {'access_token':'fixture','expires_in':3600}
            def access(self,token):return {'user_id':obj['hr_people'][0]['id'],'role':'admin','email':'admin@onboarding.example.invalid'}
            def call(self,path,token,body,limit=0):
                if path.endswith('custom_u_hr_snapshot_115'):value={'hr_people':[dict(p,email='fixture@onboarding.example.invalid',role='admin' if i==0 else 'office') for i,p in enumerate(obj['hr_people'])],'hr_records':[],'hr_audit':[],'hr_requests':[]}
                elif path.endswith('custom_u_training_127'):value={k:[] for k in ['courses','assignments','progress','attempts','audit','requests']}
                elif path.endswith('custom_u_onboarding_144'):value=obj['onboarding_144']
                else:raise AssertionError(path)
                return json.dumps(value).encode()
        with patch.dict(os.environ,{'CUSTOMU_ONBOARDING_ENABLED':'1'}):
            app=create_app(Provider(),origin,'',True,enforce_devices=False);client=app.test_client()
            self.assertEqual(client.post('/api/login',json={'email':'admin@onboarding.example.invalid','password':'fixture'},base_url=origin,headers={'Origin':origin}).status_code,200)
            response=client.post('/api/hr/backup',json={'passphrase':'fictional-recovery-passphrase'},base_url=origin,headers={'Origin':origin})
        self.assertEqual(response.status_code,200)
        recovered=json.loads(decrypt(response.data,'fictional-recovery-passphrase'))
        self.assertEqual(recovered['onboarding_144'],obj['onboarding_144']);validate_onboarding(recovered)
if __name__=='__main__':unittest.main()
