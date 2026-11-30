import base64,copy,hashlib,io,json,re,unittest
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit,parse_qs
from unittest.mock import patch
from email_delivery import Resend
from quote_email import quote_email_parts,render_quote_email,INTRO,ENDING
from test_quote_responses_133 import QuoteResponseTest,F,ORIGIN
class Links(HTMLParser):
    def __init__(self,text):super().__init__();self.links=[];self.tags=[];self.feed(text)
    def handle_starttag(self,tag,attrs):
        self.tags.append(tag)
        if tag=='a':self.links.append(dict(attrs)['href'])
class Buttons(unittest.TestCase):
    def packet(self,message='Please review the attached quote.'):
        test=QuoteResponseTest();p,a,c,config,mail=test.setup_app();test.post(c,'/api/login',{'email':'admin@example.invalid','password':'fixture'})
        r=test.post(c,'/api/email/preview',{'kind':'quote','id':F['beforeQuote']['id'],'recipient':'client@example.invalid','subject':'Your quote','message':message});self.assertEqual(r.status_code,200,r.data)
        return {**r.json['data'],'pdf_base64':r.json['pdf_base64']},r.json
    def test_three_safe_actions_and_preview(self):
        row,preview=self.packet('Hello <script>alert(1)</script>\nA & B "quote"');html=render_quote_email(row);links=Links(html)
        self.assertEqual(len(links.links),6);self.assertNotIn('script',links.tags);self.assertNotIn('form',links.tags);self.assertIn('&lt;script&gt;',html)
        for url,choice in zip(links.links[:3],['approved','changes_requested','declined']):
            parsed=urlsplit(url);self.assertEqual(parsed.netloc,urlsplit(ORIGIN).netloc);self.assertEqual(parsed.path,'/quote-review');self.assertEqual(parse_qs(parsed.query),{'response':[choice]});self.assertTrue(parsed.fragment.startswith(row['id']+'.'))
        self.assertEqual([x['url'] for x in preview['email_preview']['actions']],links.links[:3])
        self.assertEqual(preview['email_preview']['message'],'Hello <script>alert(1)</script>\nA & B "quote"');self.assertIn('custom-u-logo.png',html);self.assertIn('https://www.custom-u.com',html)
        self.assertEqual(html,render_quote_email(row));self.assertIn('Your quote is attached',html)
    def test_no_wrong_document_or_fabricated_link(self):
        row,_=self.packet()
        for override in [{'kind':'invoice'},{'kind':'catalogue'},{'id':'11111111-1111-1111-1111-111111111111'},{'message':'Old message without response link'},{'message':'Message'+INTRO+'javascript:alert(1)'+ENDING}]:
            self.assertIsNone(render_quote_email({**row,**override}))
        row['test_delivery']=True;self.assertIn('TEST ONLY',render_quote_email(row))
    def test_html_text_attachment_and_idempotency_preserved(self):
        row,_=self.packet();before=copy.deepcopy(row);sent=[]
        class Reply:
            def __enter__(self):return self
            def __exit__(self,*args):pass
            def read(self,*args):return b'{"id":"fake-provider-id"}'
        class Opener:
            def open(self,request,timeout):sent.append(request);return Reply()
        transport=Resend('re_never_used');transport.opener=Opener()
        self.assertEqual(transport.send(row)[0],'accepted');self.assertEqual(row,before);body=json.loads(sent[0].data)
        self.assertEqual(body['html'],render_quote_email(row));self.assertEqual(body['text'],row['message']);self.assertEqual(body['attachments'][0],{'filename':row['pdf_filename'],'content':row['pdf_base64']});self.assertEqual(body['attachments'][1]['content_id'],'custom-u-logo');self.assertEqual(sent[0].get_header('Idempotency-key'),'customu109/'+row['id'])
        transport.send({**row,'kind':'invoice'});self.assertIn('html',json.loads(sent[1].data))
if __name__=='__main__':unittest.main()
