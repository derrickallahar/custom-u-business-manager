"""Printable internal Code 128 labels; no price or client-facing sales data."""
from io import BytesIO
from pathlib import Path
from xml.sax.saxutils import escape

from reportlab.graphics.barcode.code128 import Code128
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas
from reportlab.platypus import KeepInFrame, Paragraph

ROOT = Path(__file__).resolve().parent
FONT = 'CUInventory'
LABEL = (216, 72)  # 3 x 1 inches at 72 points per inch
LETTER = (612, 792)


def _fit(text, width, size):
    """Keep both ends of a long field, e.g. material at left and size at right."""
    if pdfmetrics.stringWidth(text, FONT, size) <= width:
        return text
    for n in range(len(text) - 1, 1, -1):
        half = n // 2
        short = text[:n-half].rstrip() + '…' + text[-half:].lstrip()
        if pdfmetrics.stringWidth(short, FONT, size) <= width:
            return short
    return '…'


def _draw_label(c, item, style):
    row = item['data']
    code = item['barcode']
    c.drawImage(str(ROOT/'static/brand/custom-u-logo.png'), 7, 54, width=28, height=12,
                mask='auto', preserveAspectRatio=True)
    if row['variant']:
        # Reserve a full line for the physical variant even with a long product name.
        c.setFont(FONT, 7)
        c.drawString(41, 63, _fit(row['name'], 166, 7))
        c.drawString(41, 54, _fit(row['variant'], 166, 7))
    else:
        title = KeepInFrame(166, 16, [Paragraph(escape(row['name'][:85]), style)], mode='shrink')
        _, height = title.wrapOn(c, 166, 16)
        title.drawOn(c, 41, 69-height)
    bars = Code128(code, barHeight=23, barWidth=.7, humanReadable=False)
    bars.drawOn(c, (216-bars.width)/2, 22)
    c.setFont(FONT, 7)
    c.drawCentredString(108, 13, code + (' · TEST' if item['is_test'] else ''))
    c.setFont(FONT, 6)
    c.drawCentredString(108, 4, _fit((row['location'] or 'Stock') + ' · ' + row['unit'], 202, 6))


def _render(items, layout):
    if FONT not in pdfmetrics.getRegisteredFontNames():
        pdfmetrics.registerFont(TTFont(FONT, str(ROOT/'fonts/DejaVuSans.ttf')))
    out = BytesIO()
    single = layout == 'label'
    c = Canvas(out, pagesize=LABEL if single else LETTER, invariant=1)
    c.setTitle('Custom U stock labels')
    style = ParagraphStyle('name', fontName=FONT, fontSize=7, leading=8)
    for n, item in enumerate(items):
        c.saveState()
        if not single:
            # Existing sheet stock: two columns of ten with 1/2-inch page margins.
            c.translate(36 + (n % 2)*288, 792 - 36 - ((n % 20)//2 + 1)*72)
        _draw_label(c, item, style)
        c.restoreState()
        if single or n % 20 == 19 or n == len(items)-1:
            c.showPage()
    c.save()
    return out.getvalue()


def render(item, copies=1, layout='label'):
    """Print copies of a single item on label stock or Letter sheets."""
    if not 1 <= copies <= 100 or layout not in ('label', 'sheet'):
        raise ValueError('INVALID_LABEL_REQUEST')
    return _render([item]*copies, layout)


def render_batch(items):
    """One label per distinct stock item, in selection order."""
    if not isinstance(items, (list, tuple)) or not 1 <= len(items) <= 100:
        raise ValueError('INVALID_LABEL_REQUEST')
    ids, codes = set(), set()
    for item in items:
        ident, code = item.get('id'), item.get('barcode')
        if not code or code in codes or (ident is not None and ident in ids):
            raise ValueError('INVALID_LABEL_REQUEST')
        codes.add(code)
        if ident is not None:
            ids.add(ident)
    return _render(items, 'sheet')
