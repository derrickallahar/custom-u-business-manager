"""Private payslip renderer. Input is the database's immutable safe snapshot."""
from datetime import date
from decimal import Decimal
from html import escape
from io import BytesIO
from pathlib import Path
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.colors import HexColor, white

ROOT=Path(__file__).resolve().parent
pdfmetrics.registerFont(TTFont('PayrollRegular',str(ROOT/'fonts/DejaVuSans.ttf')))
pdfmetrics.registerFont(TTFont('PayrollBold',str(ROOT/'fonts/DejaVuSans-Bold.ttf')))
INK=HexColor('#202633');RED=HexColor('#ba1932');MUTED=HexColor('#626d7e');PALE=HexColor('#f4f6fa')

def money(value):return 'B$ '+format(Decimal(str(value)),',.2f')
def day(value):return date.fromisoformat(value).strftime('%d %b %Y')

def payslip_pdf(s):
    out=BytesIO();c=canvas.Canvas(out,pagesize=(612,792));c.setTitle('Custom U Payslip '+s['payslip_number']);c.setAuthor('Custom U')
    page=0;y=0
    def text(value,x,yy,size=10,bold=False,color=INK):
        c.setFillColor(color);c.setFont('PayrollBold' if bold else 'PayrollRegular',size);c.drawString(x,yy,str(value))
    def right(value,yy,size=10,bold=False,color=INK):
        c.setFillColor(color);c.setFont('PayrollBold' if bold else 'PayrollRegular',size);c.drawRightString(568,yy,str(value))
    def footer():
        c.setStrokeColor(MUTED);c.setLineWidth(.5);c.line(44,43,568,43)
        text('Confidential employee statement'+(' — VOID, retained for history' if s.get('voided') else ''),44,29,8,color=MUTED);right(str(page),29,8)
    def new_page():
        nonlocal page,y
        if page:footer();c.showPage()
        page+=1
        c.setFillColor(RED);c.rect(0,768,612,24,fill=1,stroke=0)
        text('VOID — ORIGINAL RETAINED; NOT A CURRENT PAYMENT STATEMENT' if s.get('voided') else 'PRIVATE PAYSLIP — HISTORICAL PAYMENT' if s.get('historical') else 'PRIVATE PAYSLIP',44,776,8,True,white)
        if page>1:
            c.drawImage(str(ROOT/'static/brand/custom-u-logo.png'),44,720,width=100,height=35,preserveAspectRatio=True,mask='auto')
            right('PAYSLIP — CONTINUED',739,13,True);right(s['payslip_number'],720,9)
            c.setStrokeColor(RED);c.line(44,704,568,704);y=684;return
        c.drawImage(str(ROOT/'static/brand/custom-u-logo.png'),44,704,width=138,height=48,preserveAspectRatio=True,mask='auto')
        text('Custom U',44,692,10,True);text('Create Your Vision',44,676,9,color=MUTED)
        right('PAYSLIP',726,23,True);right(s['payslip_number'],705,10);right('Private employee statement',688,9)
        c.setStrokeColor(RED);c.line(44,660,568,660);y=640
    def room(height):
        if y-height<65:new_page()
    def wrap(value,width,size=10,bold=False):
        font='PayrollBold' if bold else 'PayrollRegular';lines=[];line=''
        for word in str(value).split():
            if pdfmetrics.stringWidth(word,font,size)>width:
                if line:lines.append(line);line=''
                for char in word:
                    if pdfmetrics.stringWidth(line+char,font,size)>width:lines.append(line);line=''
                    line+=char
            elif pdfmetrics.stringWidth((line+' '+word).strip(),font,size)>width:lines.append(line);line=word
            else:line=(line+' '+word).strip()
        if line:lines.append(line)
        return lines
    def section(label):
        nonlocal y
        room(44);y-=6;c.setFillColor(PALE);c.rect(44,y-7,524,21,fill=1,stroke=0);text(label.upper(),52,y,9,True);y-=23
    def row(label,amount,bold=False):
        nonlocal y
        lines=wrap(label,390,10,bold);room(len(lines)*14+8)
        for i,line in enumerate(lines):text(line,52,y-i*14,10,bold)
        right(money(amount),y,10,bold);y-=len(lines)*14+4
    new_page()
    for line in wrap(s['employee_name'],510,14,True):text(line,44,y,14,True);y-=18
    if s.get('staff_id'):
        for line in wrap('Staff ID: '+s['staff_id'],510):text(line,44,y);y-=14
    y-=6;text('Pay period',44,y,9,color=MUTED);text('Actual payment date',350,y,9,color=MUTED);y-=16
    text(day(s['period_start'])+' — '+day(s['period_end']),44,y,11,True);text(day(s['payment_date']),350,y,11,True);y-=20
    section('Hours and wage rates');text('Base hours paid',52,y);text(str(s['paid_hours'])+' hours',222,y);right(money(s['base_rate'])+(' / pay period' if s['pay_basis']=='salary' else ' / hour'),y);y-=19
    if s['overtime_hours']:
        text('Overtime hours paid',52,y);text(str(s['overtime_hours'])+' hours',222,y);right(money(s['overtime_rate'])+' / hour',y);y-=19
    attendance=s.get('attendance') or {}
    if attendance.get('hours_worked') is not None:
        text('Hours worked this pay period',52,y);right(str(attendance['hours_worked'])+' hours',y);y-=17
    if s.get('lieu_hours'):
        text('Time in lieu credited',52,y);right(str(s['lieu_hours'])+' hours',y);y-=17
        text('Hours worked + time in lieu',52,y);right(str(s['worked_plus_lieu'])+' hours',y);y-=17
    section('Earnings')
    for item in s['earnings']:row(item['name'],item['amount'])
    row('Gross earnings',s['gross'],True);section('Employee deductions')
    for item in s['deductions']:row(item['name'],item['amount'])
    row('Total employee deductions',s['total_deductions'],True);row('Net wages',s['net'],True)
    if s['reimbursements']:
        section('Reimbursements (separate from wages)')
        for item in s['reimbursements']:row(item['name'],item['amount'])
        row('Total reimbursement',s['reimbursement'],True)
    room(166);y-=8;c.setFillColor(RED);c.rect(44,y-29,524,48,fill=1,stroke=0)
    text('VOID — FORMER RECORDED AMOUNT' if s.get('voided') else 'ACTUAL TOTAL PAID',56,y-10,9 if s.get('voided') else 11,True,white);right(money(s['actual_paid']),y-13,19,True,white);y-=52
    text('Net wages + reimbursement = recorded total',52,y,9,color=MUTED);y-=20
    text('Employer contribution: NIB '+money(s['employer_nib']),52,y);y-=15
    text('Paid by the employer; not deducted from employee wages.',52,y,9,color=MUTED);y-=20
    section('Year to date — original snapshot (void)' if s.get('voided') else 'Year to date — verified payroll records')
    for i,(label,key) in enumerate([('Gross earnings','gross'),('Employee NIB','employee_nib'),('Net wages','net')]):
        text(label,52+i*174,y,9,color=MUTED);text(money(s['ytd'][key]),52+i*174,y-18,12,True)
    footer();c.save();return out.getvalue()

def print_html(s):
    """Authenticated fallback; identifiers/notes outside the safe snapshot never enter."""
    def e(value):return escape(str(value),quote=True)
    def rows(items):return ''.join('<tr><td>'+e(x['name'])+'</td><td>'+money(x['amount'])+'</td></tr>' for x in items)
    status='<h2>VOID — retained for history, not a current payment statement</h2>' if s.get('voided') else '<h2>Historical payment</h2>' if s.get('historical') else ''
    attendance=s.get('attendance') or {}
    worked=('<br>Hours worked '+e(attendance['hours_worked'])) if attendance.get('hours_worked') is not None else ''
    lieu=('<br>Time in lieu credited '+e(s['lieu_hours'])+' hours<br>Hours worked + time in lieu '+e(s['worked_plus_lieu'])+' hours') if s.get('lieu_hours') else ''
    return ('<!doctype html><html lang="en"><meta charset="utf-8"><title>'+e(s['payslip_number'])+'</title><style>body{font:12pt Arial;margin:36px;line-height:1.5}table{width:100%;border-collapse:collapse}td{padding:4px}td:last-child{text-align:right}img{width:140px}.total{background:#eee;padding:14px}@media print{a{display:none}}</style>'
    '<img src="/workspace-assets/brand/custom-u-logo.png" alt="Custom U"><h1>Custom U · Payslip</h1><p>Create Your Vision</p>'+status+
    '<h2>'+e(s['employee_name'])+'</h2><p>'+(('Staff ID '+e(s['staff_id'])+' · ') if s.get('staff_id') else '')+e(s['payslip_number'])+'<br>Pay period '+e(s['period_start'])+' to '+e(s['period_end'])+'<br>Actual payment date '+e(s['payment_date'])+'</p>'
    '<p>Base hours paid '+e(s['paid_hours'])+' · Wage rate '+money(s['base_rate'])+(' / pay period' if s['pay_basis']=='salary' else ' / hour')+'<br>Overtime hours '+e(s['overtime_hours'])+' · Rate '+(money(s['overtime_rate'])+' / hour' if s['overtime_rate'] is not None else 'Not applicable')+worked+lieu+'</p>'
    '<h3>Earnings</h3><table>'+rows(s['earnings'])+'</table><p>Gross earnings '+money(s['gross'])+'</p><h3>Employee deductions</h3><table>'+rows(s['deductions'])+'</table><p>Total deductions '+money(s['total_deductions'])+' · Net wages '+money(s['net'])+'</p><h3>Reimbursements</h3><table>'+rows(s['reimbursements'])+'</table><p class="total"><strong>'+('VOID — former recorded amount ' if s.get('voided') else 'Actual total paid ')+money(s['actual_paid'])+'</strong></p><p>Employer contribution: NIB '+money(s['employer_nib'])+' (not deducted from employee wages)</p><h3>'+('Original YTD snapshot (void)' if s.get('voided') else 'Verified year to date')+'</h3><p>Gross '+money(s['ytd']['gross'])+' · Employee NIB '+money(s['ytd']['employee_nib'])+' · Net wages '+money(s['ytd']['net'])+'</p><p>Use your browser’s Print command to print or save this private copy. This uses the same statement and does not record another payment.</p><a href="/hr/payroll">Back to Payroll &amp; Payslips</a></html>')
