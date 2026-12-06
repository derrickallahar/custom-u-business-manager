"""Dispatch approved live invoice payment receipts with durable, once-only claims."""
import base64
from datetime import date
import hashlib
import hmac
import io
import os
import re
import time
import unicodedata

from branding import draw_logo
from catalogue_pdf import fonts, paragraph
from email_delivery import MAX_PDF, Resend, Settings, address, canonical, clean, identifier
from payment_rules import METHODS
from document_pdf import render_document
from reportlab.lib.colors import HexColor
from reportlab.pdfgen import canvas
from reportlab.platypus.doctemplate import LayoutError
from workspace_codec import parse

ENDPOINT='/rest/v1/rpc/custom_u_payment_receipts_165'

def money(cents):
    if type(cents) is not int or not 0<=cents<=10**13:raise ValueError('INVALID_RECEIPT_AMOUNT')
    return f'BSD {cents//100:,}.{cents%100:02d}'

def receipt_greeting(document, recipient):
    """Use the saved invoice contact only when that person is the recipient."""
    fallback='Good day,'
    if not isinstance(document,dict):return fallback
    snapshot=document.get('quote_snapshot')
    contact=snapshot.get('contact_snapshot') if isinstance(snapshot,dict) else None
    if not isinstance(contact,dict):return fallback
    try:
        if address(contact.get('email'))!=recipient:return fallback
        name=unicodedata.normalize('NFC',clean(contact.get('name'),160,True))
    except ValueError:
        return fallback
    if ',' in name:return fallback
    parts=name.split()
    if parts[0].casefold().rstrip('.') in {'mr','mrs','ms','miss','dr','prof','rev','hon','sir','dame'}:
        parts=parts[1:]
    if not parts:return fallback
    first=parts[0]
    if first.casefold() in {'accounts','accounting','administration','admin','billing','finance','office','reception','sales','team'}:
        return fallback
    segments=re.split(r"[-'’]",first)
    if len(first)>60 or not all(segment.isalpha() for segment in segments):return fallback
    return 'Good day '+first+','

def email_body(row, settings):
    receipt=clean(row['number'],60,True)
    if not re.fullmatch(r'CU-R-[0-9]{8}',receipt):raise ValueError('INVALID_RECEIPT_NUMBER')
    invoice=clean(row['invoice_number'],60,True)
    customer=clean(row['customer'],254,True)
    paid=money(row['amount_cents'])
    balance=money(row['balance_cents'])
    day=date.fromisoformat(row['payment_date']).isoformat()
    method=METHODS[row['method']]
    if row['amount_cents']==0:raise ValueError('INVALID_RECEIPT_AMOUNT')
    recipient=address(row['recipient'])
    try:reply=address(row.get('staff_email'))
    except ValueError:reply=settings.reply_to
    fields=(('Receipt number',receipt),('Payment date',day),('Payment method',method),
            ('Amount paid',paid),('Balance owed',balance))
    if 'invoice_document' in row:
        document=row['invoice_document']
        if not isinstance(document,dict) or document.get('number')!=invoice:raise ValueError('RECEIPT_INVOICE_MISMATCH')
        pdf=render_document('invoice',document,payment_receipt={
            'number':receipt,'date':day,'method':method,'amount_cents':row['amount_cents'],'balance_cents':row['balance_cents']})
    else:
        # Compatibility when the app is deployed before the database payload update.
        data=io.BytesIO()
        c=canvas.Canvas(data,pagesize=(612,792),invariant=1,pageCompression=1)
        c.setTitle('Custom U Payment Receipt '+receipt);c.setAuthor('Custom U')
        fonts();draw_logo(c,48,740,142)
        c.setFillColor(HexColor('#b61932'));c.rect(48,626,516,3,fill=1,stroke=0)
        paragraph(c,'Payment receipt',48,610,516,38,24,True)
        paragraph(c,'Received from '+customer,48,554,516,60,13)
        top=472
        for label,value in fields:
            c.setStrokeColor(HexColor('#e1e4ea'));c.line(48,top-43,564,top-43)
            paragraph(c,label,54,top,242,30,11)
            paragraph(c,value,300,top,252,30,11,True)
            top-=51
        paragraph(c,'Thank you for your payment. This receipt acknowledges the recorded payment. It is not a replacement invoice.',48,129,516,46,10)
        c.showPage();c.save()
        pdf=data.getvalue()
    if len(pdf)>MAX_PDF:raise ValueError('RECEIPT_PDF_TOO_LARGE')
    info='\n'.join(k+': '+v for k,v in fields)
    intro=(f'Thank you for your payment. The attached copy of invoice #{invoice} shows the payment received and the remaining balance.'
           if 'invoice_document' in row else f'Thank you for your payment. Your receipt for invoice #{invoice} is attached.')
    greeting=receipt_greeting(row.get('invoice_document'),recipient)
    body=(greeting+'\n\n'+intro+'\n\n'+info+
          '\n\nIf you have any questions, please reply to this email.\n\nKind regards,\nCustom U Accounts Team')
    return {'from':settings.sender,'to':[recipient],'reply_to':reply,
            'subject':'Custom U payment receipt '+receipt+' · Invoice '+invoice,
            'text':body,
            'attachments':[{'filename':'CustomU_'+receipt+'.pdf','content':base64.b64encode(pdf).decode('ascii')}]}

class Runner:
    def __init__(self,provider,settings,transport):
        self.provider=provider;self.settings=settings;self.transport=transport

    def live(self):
        return self.settings is not None and self.settings.ready and not self.settings.test_mode

    def signed(self,command,actor=None):
        if not self.live():raise ValueError('AUTOMATIC_RECEIPTS_UNAVAILABLE')
        message=canonical({'command':command,'actor':identifier(actor) if actor else None,'expires':int(time.time())+80,'live':True})
        sig=hmac.new(bytes.fromhex(self.settings.secret),('payment-receipt165\n'+message).encode(),hashlib.sha256).hexdigest()
        return {'message':message,'signature':sig}

    def call(self,command):
        result=parse(self.provider.call(ENDPOINT,None,{'payload':self.signed(command)},limit=1800000 if command['op']=='claim' else 40000))
        if not isinstance(result,dict) or 'error' in result:raise RuntimeError('RECEIPT_DISPATCH_UNAVAILABLE')
        return result

    def dispatch(self,payment_id=None,invoice_id=None,limit=8):
        if not self.live():return 0
        claim={'op':'claim'}
        if payment_id:claim['id']=identifier(payment_id);limit=1
        if invoice_id:claim['invoice_id']=identifier(invoice_id)
        attempts=0
        for _ in range(min(max(limit,0),30)):
            result=self.call(claim)
            if result.get('skipped'):continue
            row=result.get('delivery')
            if not row:break
            ident=identifier(row['id']);pid=None
            try:body=email_body(row,self.settings)
            except (ValueError,KeyError,TypeError,LayoutError):state='rejected'
            else:
                if self.call({'op':'check','id':ident}).get('allowed') is not True:state='cancelled'
                else:
                    try:state,pid,_=self.transport._post(body,'customu-payment-receipt-165/'+ident,10)
                    except Exception:state='uncertain'
                    if state not in ('accepted','rejected','uncertain'):state='uncertain'
            if state!='accepted':pid=None
            elif not isinstance(pid,str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,100}',pid):state,pid='uncertain',None
            attempts+=1
            # A provider timeout or failed result read never triggers a second send.
            if self.call({'op':'settle','id':ident,'state':state,'provider_id':pid}).get('settled') is not True:
                raise RuntimeError('RECEIPT_OUTCOME_UNCONFIRMED')
        return attempts

def main():
    try:
        s=Settings()
        if not s.ready or s.test_mode:return 0
        from production_app import Supabase
        n=Runner(Supabase(os.getenv('CUSTOMU_PRODUCTION_PUBLISHABLE_KEY','')),s,Resend(s.api_key)).dispatch(limit=30)
        print('Payment receipt queue processed:',n)
        return 0
    except Exception:
        print('Payment receipt queue could not complete. Review status before manually sharing another receipt.')
        return 1

if __name__=='__main__':raise SystemExit(main())
