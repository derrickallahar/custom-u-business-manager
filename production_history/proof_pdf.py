"""Deterministic branded digital proof, with aspect-preserving artwork and labelled dimensions."""
import io,math
from reportlab.pdfgen import canvas
from reportlab.lib.colors import HexColor,white
from catalogue_pdf import fonts,paragraph
from PIL import Image
from reportlab.lib.utils import ImageReader
from branding import draw_logo,SLOGAN
from product_images import checked_bytes
from proof_data import validate_data
PHONE='242-676-2328'

def photo(c,raw,x,y,width,height):
    with Image.open(io.BytesIO(raw)) as source:
        rgba=source.convert('RGBA');im=Image.new('RGB',rgba.size,'white');im.paste(rgba,mask=rgba.getchannel('A'))
        for edge,quality in ((1400,88),(1100,82),(850,78),(640,75)):
            im.thumbnail((edge,edge),Image.Resampling.LANCZOS);encoded=io.BytesIO();im.save(encoded,format='JPEG',quality=quality,optimize=True)
            if len(encoded.getvalue())<=140000:break
        encoded.seek(0);c.drawImage(ImageReader(encoded),x,y,width,height)

def dimension_arrow(c,x1,y1,x2,y2):
    """A dimension line with arrowheads at both measured edges."""
    length=math.hypot(x2-x1,y2-y1)
    if not length:return
    ux,uy=(x2-x1)/length,(y2-y1)/length
    head=min(5,length/3);wing=head*.45
    c.setStrokeColor(white);c.setFillColor(white);c.setLineWidth(.8)
    c.line(x1,y1,x2,y2)
    for x,y,direction in ((x1,y1,1),(x2,y2,-1)):
        bx,by=x+direction*head*ux,y+direction*head*uy
        path=c.beginPath();path.moveTo(x,y)
        path.lineTo(bx-wing*uy,by+wing*ux);path.lineTo(bx+wing*uy,by-wing*ux)
        path.close();c.drawPath(path,fill=1,stroke=0)

def render_proof(document,images):
    d,images=validate_data(document['data'],images);assets={x['sha256']:x for x in images};fonts()
    out=io.BytesIO();c=canvas.Canvas(out,pagesize=(792,1024),invariant=1,pageCompression=1)
    c.setTitle('Custom U Digital Proof '+document['number']);c.setAuthor(d['prepared_by'])
    per=1 if d['layout']=='one' else 2;pages=math.ceil(len(d['items'])/per)
    for page in range(pages):
        draw_logo(c,34,965,178)
        c.setStrokeColor(HexColor('#d5d5d5'));c.line(238,868,238,994)
        paragraph(c,d['prepared_by'],258,992,205,32,15,True)
        paragraph(c,d['prepared_title'],258,953,205,29,9)
        paragraph(c,PHONE+'\n'+d['prepared_email'],258,918,205,34,9)
        paragraph(c,'@customubrand',258,876,205,16,9,True)
        paragraph(c,'DIGITAL PROOF',495,956,267,45,27,True)
        paragraph(c,'CONFIDENTIAL DOCUMENT',495,913,267,22,13)
        c.setStrokeColor(HexColor('#999999'));c.line(495,867,758,867)
        paragraph(c,'Approval signature / date',495,857,267,20,10,True)
        paragraph(c,document['number']+'  ·  Revision '+str(document['version'])+'  ·  '+d['date'],34,831,724,20,10,True)
        paragraph(c,d['title'],34,805,724,36,16,True)
        paragraph(c,'Prepared for: '+document['customer_snapshot']['name'],34,764,724,22,11)
        paragraph(c,'Review copy: image resolution is reduced. Final production uses the separately retained original artwork. Please check artwork, spelling and '+('the stated dimensions' if all(i['width'] for i in d['items']) else 'any dimensions shown')+' before approving.',34,735,724,38,9)
        batch=d['items'][page*per:(page+1)*per];top=679;bottom=98;gap=16
        columns=len(batch)==2 and all(assets[i['image']]['width']<assets[i['image']]['height'] for i in batch)
        cell=top-bottom if columns else (top-bottom-gap*(len(batch)-1))/len(batch)
        for index,item in enumerate(batch):
            y=bottom if columns else top-(index+1)*cell-index*gap
            panelw=364 if columns else 744;panelx=24+index*380 if columns else 24;center=panelx+panelw/2
            c.setFillColor(HexColor('#222222'));c.roundRect(panelx,y,panelw,cell,5,fill=1,stroke=0)
            # A fixed panel never crops or distorts the supplied image. Guides follow the visible bounds.
            asset=assets[item['image']];measured=bool(item['width']);bw,bh=(panelw-112,cell-124) if measured else (panelw-48,cell-78);scale=min(bw/asset['width'],bh/asset['height']);w,h=asset['width']*scale,asset['height']*scale
            x=center-w/2;iy=y+(81 if measured else 54)+(bh-h)/2
            photo(c,checked_bytes(asset),x,iy,w,h)
            if measured:
                # Arrow endpoints align with the artwork bounds; short extension marks clarify the measurement.
                c.setStrokeColor(white);c.setLineWidth(.5)
                for edge in (x,x+w):c.line(edge,iy+h+5,edge,iy+h+21)
                for edge in (iy,iy+h):c.line(x-23,edge,x-5,edge)
                dimension_arrow(c,x,iy+h+14,x+w,iy+h+14)
                dimension_arrow(c,x-16,iy,x-16,iy+h)
                c.setFillColor(white);c.setFont('CU-Bold',11)
                c.drawCentredString(center,iy+h+27,'Width: '+item['width']+' '+item['units'])
                c.saveState();c.translate(x-28,iy+h/2);c.rotate(90)
                c.drawCentredString(0,0,'Height: '+item['height']+' '+item['units']);c.restoreState()
            paragraph(c,str(page*per+index+1)+'. '+item['caption']+'  ·  Qty: '+str(item['quantity']),panelx+24,y+(64 if measured else 43),panelw-48,32,11,False,white)
            if measured:
                unit={'in':'inches','ft':'feet','cm':'cm','mm':'mm'}[item['units']]
                paragraph(c,'Width: '+item['width']+' '+unit+'  ·  Height: '+item['height']+' '+unit,panelx+24,y+26,panelw-48,18,10,True,white)
        paragraph(c,d['notes'],34,82,724,36,9)
        paragraph(c,SLOGAN,34,32,580,18,9,True)
        c.setFillColor(HexColor('#555555'));c.setFont('CU-Regular',9);c.drawRightString(758,20,str(page+1)+' / '+str(pages));c.showPage()
    c.save();return out.getvalue()
