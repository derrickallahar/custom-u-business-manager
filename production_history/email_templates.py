"""Editable defaults for customer document emails."""
from datetime import date
import re
import unicodedata

from email_delivery import address, clean
from invoice_payment_summary import payment_view
from quote_print import money

GENERIC_GREETING='Good day,'
MONTHS=('January','February','March','April','May','June','July','August','September','October','November','December')

def display_date(value):
    day=date.fromisoformat(value)
    return f'{day.day} {MONTHS[day.month-1]} {day.year}'

def email_message(greeting,body):
    return greeting+'\n\n'+body+'\n\nKind regards,'

def customer_greeting(snapshot, recipient):
    contact=snapshot.get('contact_snapshot') if isinstance(snapshot,dict) else None
    if not isinstance(contact,dict):return GENERIC_GREETING
    try:
        if address(contact.get('email'))!=address(recipient):return GENERIC_GREETING
        name=unicodedata.normalize('NFC',clean(contact.get('name'),160,True))
    except ValueError:
        return GENERIC_GREETING
    if ',' in name:return GENERIC_GREETING
    parts=name.split()
    if parts[0].casefold().rstrip('.') in {'mr','mrs','ms','miss','dr','prof','rev','hon','sir','dame'}:
        parts=parts[1:]
    if not parts:return GENERIC_GREETING
    first=parts[0]
    if first.casefold() in {'accounts','accounting','administration','admin','billing','finance','office','reception','sales','team'}:
        return GENERIC_GREETING
    segments=re.split(r"[-'’]",first)
    if len(first)>60 or not all(segment.isalpha() for segment in segments):return GENERIC_GREETING
    return 'Good day '+first+','

def verified_invoice_revision(record, summary):
    try:ledger=payment_view(record,summary)
    except (KeyError,TypeError,ValueError):return None
    return {'document_version':record['version'],'ledger_version':ledger['ledger_version']} if ledger else None

def document_defaults(kind, record, summary, number, recipient, test=False):
    prefix='TEST - ' if test else ''
    greeting=customer_greeting(record.get('quote_snapshot',record),recipient)
    if kind=='catalogue':
        body=(f'I’ve attached our {number} for you to browse. If something catches your eye, reply with the item, '
              'the quantity you have in mind, and your deadline. We can help you narrow down the options or put together a quote.')
        return {'subject':(prefix+'Custom U Catalogue | '+number)[:160],'message':email_message(greeting,body),'greeting':greeting}
    subject=prefix+'Custom U '+kind.title()+' #'+number+' for Your Project'
    revision=None
    if kind=='quote':
        body=('Thank you for considering Custom U for your project. Your quote is attached for review. '
              'If everything looks right, select Approve Quote below. If you’d like us to adjust anything, '
              'select Request Changes and let us know what you have in mind.')
    else:
        body='I’ve attached the invoice for your project.'
        revision=verified_invoice_revision(record,summary)
        if test:
            body+=' This is a test invoice. No payment is due.'
        elif revision and summary['balance_cents']==0:
            body+=' There is no outstanding balance on this invoice.'
        elif revision:
            due=display_date(record['details']['due_date'])
            body+=(' The balance due is '+money(summary['balance_cents'])+
                   f', payable by {due}. '
                   'Bank transfer details are on the invoice. Please use '+number+
                   ' as the payment reference so we can match it to your account.')
        else:
            body+=' Please see the attached invoice for the payment details.'
    out={'subject':subject,'message':email_message(greeting,body),'greeting':greeting}
    if revision and not test:out['invoice_source_revision']=revision
    return out

def proof_email_defaults(record):
    body=('Your artwork proof is ready for review. Please check the spelling, layout, colours, and any sizes shown. '
          'If it’s ready, select Approve Proof. If something needs adjusting, select Request Changes before approving.'
          '\n\nWe’ll use the approved version as the reference for production.')
    return {'subject':('Artwork Proof for '+record['data']['title'])[:173],
            'message':email_message(GENERIC_GREETING,body)}

def statement_email_defaults(statement):
    day=display_date(statement['as_of'])
    balance=statement['totals']['balance_cents']
    balance_sentence=('The outstanding balance as of that date is '+money(balance)+'.'
                      if balance else 'There is no outstanding balance as of that date.')
    body=(f'Your account statement is attached. It shows the invoices and payments recorded through {day}. '
          +balance_sentence+'\n\nIf you’ve recently made a payment that isn’t shown, please reply with the payment '
          'date and reference so we can reconcile it.')
    return {'subject':'Custom U Account Statement as of '+day,
            'message':email_message(GENERIC_GREETING,body)+'\nCustom U Accounts Team'}
