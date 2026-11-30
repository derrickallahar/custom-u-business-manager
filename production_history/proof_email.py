"""HTML proof actions derived from the retained, server-generated review link."""
import re
from html import escape
from email_signature import split_signature,signature_html
from urllib.parse import urlsplit,urlunsplit

INTRO='\n\nReview this proof and approve, request changes or decline:\n'
ENDING='\n\nPlease submit your response on that page. Simply opening the link does not approve the proof.'
ACTIONS=(('approved','Approve proof','#b72030','#ffffff'),('changes_requested','Request changes','#253347','#ffffff'),('declined','Decline proof','#ffffff','#b72030'))

def proof_email_parts(row):
    if row.get('kind')!='proof':return None
    message,sender=split_signature(row.get('message',''))
    if not isinstance(message,str) or INTRO not in message or not message.endswith(ENDING):return None
    intro,tail=message.rsplit(INTRO,1);link=tail[:-len(ENDING)]
    if not re.fullmatch(r'https://[A-Za-z0-9][A-Za-z0-9.:-]*/proof-review#'+re.escape(str(row.get('id','')))+r'\.[a-f0-9]{64}',link):return None
    url=urlsplit(link)
    actions=[{'label':label,'url':urlunsplit((url.scheme,url.netloc,url.path,'response='+decision,url.fragment)),'background':background,'color':color} for decision,label,background,color in ACTIONS]
    return {'message':intro,'signature':sender,'actions':actions,'origin':urlunsplit((url.scheme,url.netloc,'','','')),'number':str(row.get('document_number','')),'test':row.get('test_delivery') is True}

def render_proof_email(row):
    parts=proof_email_parts(row)
    if parts is None:return None # Older messages and other document kinds keep their existing text transport.
    def text(value):return escape(value).replace('\r\n','\n').replace('\r','\n').replace('\n','<br>')
    buttons=''.join('<tr><td style="padding:0 0 10px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" bgcolor="'+a['background']+'" style="border:1px solid #b72030;border-radius:6px"><a href="'+escape(a['url'],quote=True)+'" style="display:block;padding:14px 20px;font:600 16px Arial,sans-serif;line-height:22px;color:'+a['color']+';text-decoration:none;border-radius:6px">'+a['label']+'</a></td></tr></table></td></tr>' for a in parts['actions'])
    test='<p style="padding:12px;background:#fff1cf;font-weight:bold">TEST ONLY — this response does not approve a live order.</p>' if parts['test'] else ''
    return ('<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta charset="utf-8"><title>Custom U proof</title></head>'
      '<body style="margin:0;padding:0;background:#f5f6fa;color:#202530;font:16px Arial,sans-serif">'
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f5f6fa"><tr><td align="center" style="padding:24px 12px">'
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="max-width:600px;border:1px solid #e0e3e9"><tr><td style="padding:28px 24px;border-top:4px solid #b72030">'
      '<img src="'+escape(parts['origin']+'/workspace-assets/brand/custom-u-logo.png',quote=True)+'" width="160" alt="Custom U" style="display:block;border:0;height:auto">'
      '<h1 style="font-size:22px;line-height:30px;margin:24px 0 16px">Proof '+text(parts['number'])+'</h1>'+test+
      '<p style="line-height:25px;margin:0 0 22px">'+text(parts['message'])+'</p>'
      '<p style="line-height:25px">Your proof is attached. After reviewing it, choose your response:</p>'
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0">'+buttons+'</table>'
      '<p style="font-size:14px;line-height:22px;color:#606772">Each button opens a short confirmation page. Choose Request changes to add your notes. Your response is recorded only when you confirm it on that page.</p>'
      +signature_html(parts['signature'])+'</td></tr></table></td></tr></table></body></html>')
