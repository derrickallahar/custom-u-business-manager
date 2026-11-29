"""Validate proof revisions, image hashes, emailed PDFs and response references on backup/recovery."""
from datetime import datetime
from uuid import UUID
from proof_data import validate_data
from email_delivery import checked_pdf,address

def validate_proofs(snapshot,required=False):
    v=snapshot.get('digital_proofs')
    if v is None and not required:return
    def require(ok):
        if not ok:raise ValueError('PROOF_INTEGRITY')
    def uid(x):require(isinstance(x,str) and str(UUID(x))==x)
    def stamp(x):require(isinstance(x,str) and datetime.fromisoformat(x.replace('Z','+00:00')).tzinfo is not None)
    require(isinstance(v,dict) and set(v)=={'proofs','assets','versions','emails','responses','notifications','mail'} and all(isinstance(x,list) for x in v.values()))
    proofs={r['id']:r for r in v['proofs']};require(len(proofs)==len(v['proofs']))
    assets={}
    from product_images import checked_bytes
    for a in v['assets']:
        key=(a['proof_id'],a['sha256']);require(a['proof_id'] in proofs and key not in assets and a['data']['sha256']==a['sha256']);checked_bytes(a['data']);assets[key]=a['data']
    revisions={};numbers=set()
    for row in v['versions']:
        key=(row['proof_id'],row['version']);d=row['record'];require(key not in revisions and row['proof_id'] in proofs and d['id']==row['proof_id'] and d['version']==row['version'])
        uid(d['id']);uid(d['customer_id']);uid(d['created_by']);uid(d['updated_by']);stamp(d['created_at']);stamp(d['updated_at'])
        require(type(d['version']) is int and d['version']>0 and isinstance(d['customer_snapshot'].get('name'),str))
        ims=[assets[(d['id'],k)] for k in {i['image'] for i in d['data']['items']}];clean,_=validate_data(d['data'],ims);require(clean==d['data']);revisions[key]=d
    for ident,p in proofs.items():
        require(p['number'] not in numbers);numbers.add(p['number']);require(revisions.get((ident,p['version']))==p)
        require({k[1] for k in revisions if k[0]==ident}==set(range(1,p['version']+1)))
        for version in range(1,p['version']+1):require(revisions[(ident,version)]['number']==p['number'] and revisions[(ident,version)]['created_by']==p['created_by'])
    emails={}
    for e in v['emails']:
        uid(e['id']);uid(e['actor_id']);require(e['id'] not in emails and e['kind']=='proof' and e['state'] in ('attempted','accepted','rejected','uncertain') and type(e['test_delivery']) is bool)
        q=revisions.get((e['document_id'],e['document_version']));require(q is not None and q['number']==e['document_number']);checked_pdf(e);address(e['recipient']);address(e['reply_to']);stamp(e['created_at']);stamp(e['updated_at']);emails[e['id']]=e
    responses={};seen=set()
    for x in v['responses']:
        uid(x['id']);stamp(x['responded_at']);e=emails.get(x['email_id']);require(e is not None and x['id'] not in responses and (x['proof_id'],x['proof_version'])==(e['document_id'],e['document_version']) and x['sender_id']==e['actor_id'] and type(x['is_test']) is bool and x['is_test']==e['test_delivery'])
        key=(x['proof_id'],x['proof_version'],x['is_test']);require(key not in seen);seen.add(key)
        require(x['decision'] in ('approved','changes_requested','declined') and isinstance(x['respondent_name'],str) and 1<=len(x['respondent_name'])<=160 and isinstance(x['comments'],str) and len(x['comments'])<=2000 and (x['decision']!='changes_requested' or bool(x['comments'].strip())));responses[x['id']]=x
    notices=set()
    for n in v['notifications']:
        uid(n['user_id']);key=(n['response_id'],n['user_id']);require(n['response_id'] in responses and key not in notices);notices.add(key)
        if n['read_at'] is not None:stamp(n['read_at'])
    mails=set()
    for a in v['mail']:
        require(a['response_id'] in responses and a['response_id'] not in mails and a['state'] in ('pending','attempted','accepted','rejected','uncertain','suppressed'));mails.add(a['response_id']);stamp(a['created_at']);stamp(a['updated_at']);require(not responses[a['response_id']]['is_test'] or a['state']=='suppressed')
        recipients=set()
        for person in a['recipients']:
            key=(a['response_id'],person['user_id']);require(key in notices and key not in recipients);recipients.add(key);address(person['email'])
    require(mails==set(responses))
