"""Audit validation for customer corrections and reversible document deletion."""
import re
from datetime import datetime
from quote_rules import need
PARTIES={'customer_id','contact_id','customer_snapshot','contact_snapshot'}
INVOICE_PARTIES=PARTIES|{'customer_version','contact_version','original_quote_party'}

def original_quote(snapshot):
    q=dict(snapshot)
    if 'original_quote_data' in q:q['data']=q.pop('original_quote_data')
    if 'original_quote_party' in q:
        q.update(q.pop('original_quote_party'));q.pop('customer_version',None);q.pop('contact_version',None)
    return q

def transition(kind,before,after):
    if not before:return None
    if after['version']!=before['version']+1:return None
    def same(a,b,mutable):return {k:v for k,v in a.items() if k not in mutable}=={k:v for k,v in b.items() if k not in mutable}
    bs,as_=before['status'],after['status']
    if (bs in ('draft','issued') and as_=='deleted' or bs=='deleted' and as_ in ('draft','issued')) and same(before,after,{'version','updated_at','status'}):return 'delete' if as_=='deleted' else 'restore'
    if bs!=as_ or bs not in ('draft','issued'):return None
    if kind=='quote':
        if same(before,after,PARTIES|{'version','updated_at','data'}) and before['data']==after['data']:return 'change_customer'
    elif same(before,after,{'version','updated_at','quote_snapshot','details'}):
        bq,aq=before['quote_snapshot'],after['quote_snapshot']
        if not same(bq,aq,INVOICE_PARTIES) or not same(before['details'],after['details'],{'billing_address','billing_tax_id','document_type'}):return None
        if before['quote_id'] is not None:
            expected=bq.get('original_quote_party',{k:bq[k] for k in PARTIES})
            if aq.get('original_quote_party')!=expected:return None
        elif 'original_quote_party' in aq:return None
        return 'change_customer'
    return None

def audits(snapshot):
    return [('quote',a) for a in snapshot.get('audit',[]) if a.get('entity')=='quote']+[('invoice',a) for a in snapshot.get('invoice_audit',[])]

def requires_metadata(kind,before,after):
    if not before:return False
    if 'deleted' in (before['status'],after['status']):return True
    bq=before if kind=='quote' else before['quote_snapshot'];aq=after if kind=='quote' else after['quote_snapshot']
    return ((before['status']=='issued' or kind=='invoice' and before['quote_id'] is not None) and any(bq.get(k)!=aq.get(k) for k in PARTIES|{'original_quote_party'}))

def validate_document_changes(snapshot,required=False):
    rows=snapshot.get('document_actions_142')
    candidates=audits(snapshot)
    if rows is None:
        need(not required and not any(requires_metadata(k,a['before_record'],a['after_record']) for k,a in candidates));return
    need(isinstance(rows,list) and len(rows)<=100000)
    history={(k,a['after_record']['id'],a['after_record']['version']):a for k,a in candidates}
    events={};requests=set()
    for r in rows:
        need(isinstance(r,dict) and set(r)=={'request_id','kind','document_id','action','reason','before_version','after_version','actor_id','created_at','payload'})
        need(isinstance(r['request_id'],str) and re.fullmatch(r'[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}',r['request_id']) is not None and r['request_id'] not in requests);requests.add(r['request_id'])
        need(r['kind'] in ('quote','invoice') and r['action'] in ('change_customer','delete','restore') and isinstance(r['reason'],str) and 1<=len(r['reason'].strip())<=500)
        need(type(r['before_version']) is int and type(r['after_version']) is int and r['after_version']==r['before_version']+1)
        datetime.fromisoformat(r['created_at'].replace('Z','+00:00'))
        key=(r['kind'],r['document_id'],r['after_version']);need(key not in events);events[key]=r;a=history.get(key);need(a is not None and a['actor_id']==r['actor_id'])
        before,after=a['before_record'],a['after_record'];need(before is not None and before['version']==r['before_version'] and transition(r['kind'],before,after)==r['action'])
        p=r['payload'];need(isinstance(p,dict) and p.get('op')==r['action'] and p.get('kind')==r['kind'] and p.get('id')==r['document_id'] and p.get('request_id')==r['request_id'] and p.get('version')==r['before_version'] and p.get('confirm') is True and p.get('reason','').strip()==r['reason'])
        if r['action']=='change_customer':
            q=after if r['kind']=='quote' else after['quote_snapshot'];need(q['customer_id']==p.get('customer_id') and q['contact_id']==p.get('contact_id'))
            if r['kind']=='invoice':need(after['details']['document_type']==p.get('document_type'))
        if r['kind']=='invoice' and r['action'] in ('delete','change_customer'):
            need(not any(v['invoice_id']==r['document_id'] and v['invoice_version']<=r['before_version'] for name in ('payments','credits','refunds') for v in snapshot.get(name,[])))
    for k,a in candidates:
        before,after=a['before_record'],a['after_record'];key=(k,after['id'],after['version'])
        if requires_metadata(k,before,after):need(key in events)
        if key in events and events[key]['action']=='restore':
            prior=history.get((k,after['id'],before['version']));need(prior is not None and prior['before_record']['status']==after['status'] and (k,after['id'],before['version']) in events and events[(k,after['id'],before['version'])]['action']=='delete')
