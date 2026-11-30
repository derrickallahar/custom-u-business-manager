"""Administrator-maintained sender identity, frozen with each reviewed email."""
import base64,json
from html import escape
from email_delivery import address,clean
from branding import BRAND,SLOGAN

PHONE='242-676-2328'
WEBSITE='https://www.custom-u.com'
SEPARATOR='\n\n-- \n'
CID='custom-u-logo'

def current_sender(provider,rec,me,failure):
    value=json.loads(provider.call('/rest/v1/rpc/custom_u_document_sender_141',rec['token'],{},limit=4096))
    if not isinstance(value,dict):raise failure('INVALID_PROVIDER_RESPONSE',503)
    if value.get('error'):raise failure(value['error'],403 if value['error']=='ACCESS_DENIED' else 409)
    if value.get('user_id')!=me.get('user_id'):raise failure('ACCESS_DENIED',403)
    try:
        return {'name':clean(value.get('name'),100,True),'title':clean(value['title'],120,True) if value.get('title') else '', 'email':address(value.get('email'))}
    except (ValueError,TypeError,KeyError):raise failure('STAFF_SIGNATURE_REQUIRED',409) from None

def footer(sender):
    return SEPARATOR+'\n'.join([sender['name'],sender['title'],sender['email'],'Office: '+PHONE,'Custom U | '+SLOGAN,WEBSITE])

def split_signature(message):
    if not isinstance(message,str) or SEPARATOR not in message:return message,None
    body,tail=message.rsplit(SEPARATOR,1);lines=tail.split('\n')
    if len(lines)!=6 or lines[3:]!=['Office: '+PHONE,'Custom U | '+SLOGAN,WEBSITE]:return message,None
    try:
        signature={'name':clean(lines[0],100,True),'title':clean(lines[1],120,True) if lines[1] else '', 'email':address(lines[2])}
    except ValueError:return message,None
    return body,signature

def signature_html(sender):
    if not sender:return ''
    title='<br>'+escape(sender['title']) if sender['title'] else ''
    return ('<div style="margin-top:24px;padding-top:20px;border-top:1px solid #e0e3e9;font:16px Arial,sans-serif;line-height:25px;color:#202530">'
        '<strong>'+escape(sender['name'])+'</strong>'+title+'<br>'
        '<a href="mailto:'+escape(sender['email'],quote=True)+'" style="color:#202530">'+escape(sender['email'])+'</a><br>'
        'Office: <a href="tel:+12426762328" style="color:#202530">'+PHONE+'</a>'
        '<p style="margin:16px 0 6px"><a href="'+WEBSITE+'"><img src="cid:'+CID+'" width="176" alt="Custom U — visit our website" style="display:block;width:176px;max-width:100%;height:auto;border:0"></a></p>'
        '<p style="margin:0;color:#b72030;font-size:14px">'+escape(SLOGAN)+'</p></div>')

def logo_attachment():
    return {'filename':'custom-u-logo.png','content':base64.b64encode((BRAND/'custom-u-logo.png').read_bytes()).decode(),'content_id':CID}

def email_parts(row):
    if row.get('kind')=='quote':
        from quote_email import quote_email_parts
        return quote_email_parts(row)
    if row.get('kind')=='proof':
        from proof_email import proof_email_parts
        return proof_email_parts(row)
    body,sender=split_signature(row.get('message',''))
    return {'message':body,'signature':sender,'actions':[]} if sender else None

def render_document_email(row):
    body,sender=split_signature(row.get('message',''))
    if not sender:return None
    text=escape(body).replace('\r\n','\n').replace('\r','\n').replace('\n','<br>')
    return ('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Custom U</title></head>'
        '<body style="margin:0;padding:24px 12px;background:#f5f6fa;color:#202530;font:16px Arial,sans-serif">'
        '<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:600px;margin:auto;background:#fff;border:1px solid #e0e3e9"><tr><td style="padding:28px 24px;border-top:4px solid #b72030">'
        '<p style="line-height:25px">'+text+'</p>'+signature_html(sender)+'</td></tr></table></body></html>')
