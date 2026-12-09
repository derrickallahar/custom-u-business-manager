"""Printable internal Code 128 labels; no price or client-facing sales data."""
from pathlib import Path
from io import BytesIO
from xml.sax.saxutils import escape
from reportlab.pdfgen.canvas import Canvas
from reportlab.graphics.barcode.code128 import Code128
from reportlab.platypus import Paragraph, KeepInFrame
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont

ROOT=Path(__file__).resolve().parent

def render(item,copies=1,layout='label'):
    if not 1<=copies<=100 or layout not in ('label','sheet'):
        raise ValueError('INVALID_LABEL_REQUEST')
    font='CUInventory'
    if font not in pdfmetrics.getRegisteredFontNames():
        pdfmetrics.registerFont(TTFont(font,str(ROOT/'fonts/DejaVuSans.ttf')))
    out=BytesIO();c=Canvas(out,pagesize=(216,72) if layout=='label' else (612,792),invariant=1)
    c.setTitle('Custom U stock labels')
    name=item['data']['name']+(' — '+item['data']['variant'] if item['data']['variant'] else '')
    code=item['barcode'];style=ParagraphStyle('name',fontName=font,fontSize=7,leading=8)
    for n in range(copies):
        if layout=='label':x,y=0,0
        else:x,y=36+(n%2)*288,792-36-((n%20)//2+1)*72
        c.saveState();c.translate(x,y)
        c.drawImage(str(ROOT/'static/brand/custom-u-logo.png'),7,54,width=28,height=12,mask='auto',preserveAspectRatio=True)
        p=KeepInFrame(166,16,[Paragraph(escape(name[:85]),style)],mode='shrink');_,h=p.wrapOn(c,166,16);p.drawOn(c,41,69-h)
        b=Code128(code,barHeight=23,barWidth=.7,humanReadable=False)
        b.drawOn(c,(216-b.width)/2,22)
        c.setFont(font,7);c.drawCentredString(108,13,code+(' · TEST' if item['is_test'] else ''))
        c.setFont(font,6);c.drawCentredString(108,4,(item['data']['location'] or 'Stock')[:45]+' · '+item['data']['unit'])
        c.restoreState()
        if layout=='label' or n%20==19 or n==copies-1:c.showPage()
    c.save();return out.getvalue()
