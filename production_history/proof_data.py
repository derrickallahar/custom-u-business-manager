"""Validated review images and physical dimensions; production originals are never modified."""
import re
from decimal import Decimal,InvalidOperation
from email_delivery import identifier,address,clean
from product_images import checked_bytes

def validate_data(data,images):
    if not isinstance(data,dict) or set(data)!={'title','prepared_by','prepared_title','prepared_email','date','layout','notes','items'}:raise ValueError('INVALID_PROOF')
    out={k:clean(data[k],n,True) for k,n in [('title',160),('prepared_by',100)]}
    out['prepared_title']=clean(data['prepared_title'],120,True) if data['prepared_title']!='' else ''
    out['prepared_email']=address(data['prepared_email'])
    from datetime import date
    out['date']=date.fromisoformat(data['date']).isoformat()
    if data['layout'] not in ('one','two'):raise ValueError('INVALID_PROOF')
    out['layout']=data['layout'];out['notes']=clean(data['notes'],500) if data['notes'] else ''
    if not isinstance(data['items'],list) or not 1<=len(data['items'])<=8 or not isinstance(images,list) or len(images)>8:raise ValueError('PROOF_IMAGE_LIMIT')
    assets={}
    for image in images:
        checked_bytes(image);assets[image['sha256']]={k:image[k] for k in ('content_base64','sha256','width','height','size_bytes')}
    out['items']=[]
    for item in data['items']:
        if not isinstance(item,dict) or set(item)!={'image','width','height','units','caption','quantity'} or item['image'] not in assets:raise ValueError('INVALID_PROOF')
        row={'image':item['image'],'caption':clean(item['caption'],160,True),'units':item['units']}
        if row['units'] not in ('in','ft','cm','mm'):raise ValueError('INVALID_DIMENSIONS')
        if item['width']==item['height']=='':
            row.update(width='',height='')
        else:
            for k in ('width','height'):
                try:
                    v=Decimal(str(item[k]))
                    if not v.is_finite() or not 0<v<=100000 or v.as_tuple().exponent < -3:raise ValueError()
                except (InvalidOperation,ValueError):raise ValueError('INVALID_DIMENSIONS') from None
                row[k]=format(v.normalize(),'f')
        if type(item['quantity']) is not int or not 1<=item['quantity']<=100000:raise ValueError('INVALID_QUANTITY')
        row['quantity']=item['quantity'];out['items'].append(row)
    used={x['image'] for x in out['items']}
    return out,[assets[k] for k in sorted(used)]
