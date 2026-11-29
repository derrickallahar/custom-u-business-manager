"""Validate the optional customer-response audit extension in workspace backups."""
from datetime import datetime
from uuid import UUID

def validate_quote_responses(snapshot, required=False):
    value=snapshot.get('quote_responses')
    if value is None and not required:return
    def require(ok):
        if not ok:raise ValueError('QUOTE_RESPONSE_INTEGRITY')
    def uid(v):
        require(isinstance(v,str) and str(UUID(v))==v)
    def timestamp(v):
        require(isinstance(v,str) and datetime.fromisoformat(v.replace('Z','+00:00')).tzinfo is not None)
    require(isinstance(value,dict) and set(value)=={'managers','manager_audit','responses','notifications','mail'})
    require(all(isinstance(v,list) for v in value.values()))
    managers={};seen=set()
    for event in value['manager_audit']:
        require(type(event['id']) is int and event['id']>0 and event['id'] not in seen);seen.add(event['id'])
        uid(event['employee_id']);uid(event['actor_id']);timestamp(event['happened_at'])
        before=managers.get(event['employee_id']);after=event['after_record']
        require(event['before_record']==before and after['employee_id']==event['employee_id'] and after['updated_by']==event['actor_id'])
        require(after['version']==(before['version']+1 if before else 1))
        if after['manager_id'] is not None:uid(after['manager_id']);require(after['manager_id']!=after['employee_id'])
        timestamp(after['updated_at']);managers[event['employee_id']]=after
    require(len(value['managers'])==len(managers) and {r['employee_id']:r for r in value['managers']}==managers)
    emails={r['id']:r for r in snapshot.get('email_deliveries',[])};quotes={r['id']:r for r in snapshot['quotes']};responses={};versions=set()
    for r in value['responses']:
        uid(r['id']);uid(r['sender_id']);timestamp(r['responded_at']);require(r['id'] not in responses)
        e=emails.get(r['email_id']);q=quotes.get(r['quote_id']);require(e is not None and q is not None)
        require(e['kind']=='quote' and e['document_id']==q['id'] and e['document_version']==r['quote_version'] and e['actor_id']==r['sender_id'])
        require(type(r['quote_version']) is int and 0<r['quote_version']<=q['version'] and type(r['is_test']) is bool and r['is_test']==e['test_delivery'])
        key=(q['id'],r['quote_version'],r['is_test']);require(key not in versions);versions.add(key)
        require(r['decision'] in ('approved','changes_requested','declined') and isinstance(r['respondent_name'],str) and 1<=len(r['respondent_name'])<=160 and isinstance(r['comments'],str) and len(r['comments'])<=2000)
        require(r['decision']!='changes_requested' or bool(r['comments'].strip()));responses[r['id']]=r
    notices=set()
    for n in value['notifications']:
        uid(n['user_id']);key=(n['response_id'],n['user_id']);require(key not in notices and n['response_id'] in responses);notices.add(key)
        if n['read_at'] is not None:timestamp(n['read_at'])
    mail=set()
    for row in value['mail']:
        ident=row['response_id'];require(ident in responses and ident not in mail);mail.add(ident)
        require(row['state'] in ('pending','attempted','accepted','rejected','uncertain','suppressed'))
        require(not responses[ident]['is_test'] or row['state']=='suppressed');timestamp(row['created_at']);timestamp(row['updated_at'])
        require(isinstance(row['recipients'],list));recipients=set()
        for person in row['recipients']:
            uid(person['user_id']);require((ident,person['user_id']) in notices and person['user_id'] not in recipients and isinstance(person['email'],str));recipients.add(person['user_id'])
    require(mail==set(responses))
