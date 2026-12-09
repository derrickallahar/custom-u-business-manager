"""Validate inventory backups by replaying the immutable audit and quantity ledger."""
from decimal import Decimal
from datetime import datetime
import re

UUID=re.compile(r'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$')
UNITS={'each','sheet','box','pack','roll','ft','m','sqft','sqm','ml','l','kg'}
WHOLE={'each','sheet','box','pack','roll'}

def require(ok):
    if not ok:raise ValueError('INVALID_INVENTORY_BACKUP')

def uid(v):require(isinstance(v,str) and UUID.fullmatch(v))
def date(v):
    require(isinstance(v,str));d=datetime.fromisoformat(v.replace('Z','+00:00'));require(d.tzinfo is not None);return d

def number(v,signed=False):
    require(isinstance(v,str) and re.fullmatch(r'-?(0|[1-9][0-9]{0,8})\.[0-9]{3}' if signed else r'(0|[1-9][0-9]{0,8})\.[0-9]{3}',v))
    n=Decimal(v);require(abs(n)<=Decimal('999999999.999'));return n

def item(r):
    require(isinstance(r,dict) and set(r)=={'id','serial','barcode','is_test','data','active','quantity','version','created_at','updated_at'})
    uid(r['id']);require(type(r['serial']) is int and r['serial']>0 and type(r['version']) is int and r['version']>0)
    require(type(r['active']) is bool and type(r['is_test']) is bool)
    require(r['barcode']=='CU-'+('T-' if r['is_test'] else 'S-')+str(r['serial']).zfill(8))
    require(date(r['updated_at'])>=date(r['created_at']))
    d=r['data'];require(isinstance(d,dict) and set(d)=={'name','variant','kind','unit','location','reorder_level','notes'})
    for k,v in d.items():
        require(isinstance(v,str) and v==v.strip() and len(v)<=(1000 if k=='notes' else 160 if k=='name' else 120) and not re.search(r'[\x00-\x1f\x7f]',v))
    require(bool(d['name']) and d['kind'] in ('item','material') and d['unit'] in UNITS)
    qty=number(r['quantity']);minimum=number(d['reorder_level'])
    if d['unit'] in WHOLE:require(qty==int(qty) and minimum==int(minimum))
    require(r['active'] or qty==0)

def validate_inventory(obj):
    inv=obj['inventory'];require(isinstance(inv,dict) and set(inv)=={'items','movements','audit'})
    require(all(isinstance(inv[k],list) for k in inv))
    records={};barcodes=set();serials=set()
    for r in inv['items']:
        item(r);require(r['id'] not in records and r['barcode'] not in barcodes and r['serial'] not in serials)
        records[r['id']]=r;barcodes.add(r['barcode']);serials.add(r['serial'])
    moves={};serials=set()
    for m in inv['movements']:
        require(isinstance(m,dict) and set(m)=={'id','serial','item_id','kind','quantity','delta','before_quantity','after_quantity','reference','reason','actor_id','actor_label','happened_at','request','item_version'})
        uid(m['id']);uid(m['actor_id']);require(m['item_id'] in records and m['id'] not in moves and type(m['serial']) is int and m['serial']>0 and m['serial'] not in serials)
        date(m['happened_at']);require(isinstance(m['actor_label'],str) and 1<=len(m['actor_label'])<=254)
        require(m['kind'] in ('receive','issue','count') and type(m['item_version']) is int and m['item_version']>1)
        q=number(m['quantity']);delta=number(m['delta'],True);before=number(m['before_quantity']);after=number(m['after_quantity'])
        require(after==before+delta and delta!=0)
        require(delta==(q if m['kind']=='receive' else -q if m['kind']=='issue' else q-before))
        require(m['kind']=='count' or q>0)
        for k,lo,hi in [('reference',0,160),('reason',3,500)]:require(isinstance(m[k],str) and lo<=len(m[k])<=hi and m[k]==m[k].strip() and not re.search(r'[\x00-\x1f\x7f]',m[k]))
        p=m['request'];require(isinstance(p,dict) and set(p)=={'op','id','request_id','version','kind','quantity','reference','reason','confirm'})
        require(p['op']=='move' and p['id']==m['item_id'] and p['request_id']==m['id'] and p['kind']==m['kind'] and p['confirm'] is True and type(p['version']) is int and p['version']==m['item_version']-1)
        require(isinstance(p['quantity'],str) and re.fullmatch(r'(0|[1-9][0-9]{0,8})(\.[0-9]{1,3})?',p['quantity']) and Decimal(p['quantity'])==q)
        require(isinstance(p['reference'],str) and isinstance(p['reason'],str) and p['reference'].strip()==m['reference'] and p['reason'].strip()==m['reason'])
        moves[m['id']]=m;serials.add(m['serial'])
    latest={};seen=set();seen_moves=set();moved=set()
    for a in sorted(inv['audit'],key=lambda r:r['id']):
        require(isinstance(a,dict) and set(a)=={'id','item_id','actor_id','happened_at','operation','movement_id','before_record','after_record'})
        require(type(a['id']) is int and a['id']>0 and a['id'] not in seen);seen.add(a['id']);uid(a['actor_id']);date(a['happened_at'])
        before=a['before_record'];after=a['after_record'];item(after)
        require(a['item_id'] in records and after['id']==a['item_id'] and before==latest.get(a['item_id']))
        if before is None:
            require(a['operation']=='create' and a['movement_id'] is None and after['version']==1 and number(after['quantity'])==0)
        else:
            require(after['version']==before['version']+1 and all(after[k]==before[k] for k in ('id','serial','barcode','is_test','created_at')) and date(after['updated_at'])>=date(before['updated_at']))
            if a['operation']=='edit':
                require(a['movement_id'] is None and before['quantity']==after['quantity'])
                if a['item_id'] in moved:require(before['data']['unit']==after['data']['unit'])
            else:
                mid=a['movement_id'];require(a['operation']=='move' and mid in moves and mid not in seen_moves);seen_moves.add(mid);moved.add(a['item_id']);m=moves[mid]
                require(m['actor_id']==a['actor_id'] and m['item_id']==a['item_id'] and m['item_version']==after['version'])
                require(m['before_quantity']==before['quantity'] and m['after_quantity']==after['quantity'])
                require(before['active'] and after['active'] and after['data']==before['data'])
                if after['data']['unit'] in WHOLE:require(number(m['quantity'])==int(number(m['quantity'])))
        latest[a['item_id']]=after
    require(latest==records and seen_moves==set(moves))
    return inv
