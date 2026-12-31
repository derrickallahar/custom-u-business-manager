"""Quarterly staff reports. All identities, dates and eligibility come from the private RPC."""
from collections import defaultdict
from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP
from html import escape
from io import BytesIO
from pathlib import Path
from zoneinfo import ZoneInfo
from flask import jsonify, request, send_file
from workspace_codec import parse
from queue_kpis import queue_counts, rating
from staff_access import can

NASSAU = ZoneInfo('America/Nassau')

MONTHLY_ACTIVITY_TEXT = {
    'Distinct jobs handed over in the week.': 'Distinct jobs handed over in the month.',
    'Unique quotes accepted by email provider this week.': 'Unique quotes accepted by email provider this month.',
    'Approved this week': 'Approved this month',
    'This week’s sent quotes still awaiting a response on the current version.':
        'This month’s sent quotes still awaiting a response on the current version.',
    'Unique invoices accepted by email provider this week.': 'Unique invoices accepted by email provider this month.',
    'Receipts this week': 'Receipts this month',
}


def local(value):
    return datetime.fromisoformat(value.replace('Z', '+00:00')).astimezone(NASSAU)


def quarter(day):
    return f'{day.year} Q{(day.month - 1) // 3 + 1}'


def rounded(value):
    return float(Decimal(value).quantize(Decimal('.01'), rounding=ROUND_HALF_UP))


def cadence(row):
    # The lane selects the employee's form, even when they also file monthly.
    return row.get('cadence') or row['lane']


def describe(row, now):
    due = local(row['due_at'])
    submitted = row.get('first_submitted_at')
    row['quarter'] = quarter(datetime.fromisoformat(row['ends']))
    row['deadline_quarter'] = quarter(due)
    if row['waived']:
        status, credit = 'Waived', None
    elif submitted:
        when = local(submitted)
        status, credit = ('On time', 1) if when <= due else ('Late', .5 if when <= local(row['half_until']) else 0)
    elif now > due:
        status, credit = ('Overdue' if now <= local(row['half_until']) else 'Missed'), 0
    else:
        status, credit = ('Due today' if due.date() == now.date() else 'Upcoming'), None
    row.update(status=status, credit=credit)
    if 'fields' in row:
        row['decision'] = row['fields'].get('decision','')
    if row['lane'] == 'weekly' and cadence(row) == 'monthly':
        # Use the same activity data in the API and PDF. Leave recorded values,
        # user-entered notes and work links untouched.
        for group in (row.get('metrics') or {}).get('groups', []):
            for item in group.get('items', []):
                for field in ('label', 'hint'):
                    if item.get(field) in MONTHLY_ACTIVITY_TEXT:
                        item[field] = MONTHLY_ACTIVITY_TEXT[item[field]]
    return row


KPI_START = '2027-01-01'


def training_items(assignments, now):
    """The first successful completion counts. The due day runs through local midnight."""
    today = now.astimezone(NASSAU).date().isoformat()
    for assignment in assignments:
        due = assignment.get('due_date')
        if not due or due < KPI_START:
            continue
        completed = assignment.get('completed_at')
        day = local(completed).date().isoformat() if completed else None
        if due >= today:
            status = 'Completed early' if day else 'Pending'
        elif not day:
            status = 'Missed'
        elif day <= due:
            status = 'On time'
        else:
            status = 'Late'
        yield assignment['employee_id'], dict(title=assignment['title'], due_date=due,
            completed_at=completed, status=status)


def training_summary(items):
    counts = defaultdict(int)
    for item in items:
        counts[item['status']] += 1
    due = counts['On time'] + counts['Late'] + counts['Missed']
    return dict(due=due, on_time=counts['On time'], late=counts['Late'], missed=counts['Missed'],
                pending=len(items)-due, points=rounded(Decimal(10)*counts['On time']/due) if due else None,
                items=sorted(items, key=lambda item: (item['due_date'], item['title'])))


def score(rows, definitions, now, training=(), definitions_192=None):
    # Pool eligible cases before weighting. A quiet week cannot cancel a busy one.
    reviews, deadlines, pending = defaultdict(list), defaultdict(list), defaultdict(int)
    periods, expected, reviewed = {}, defaultdict(int), defaultdict(int)
    # Monthly reports cover the full calendar month. Weekly counts are indivisible,
    # so check both ends of each week, including across a quarter or year boundary.
    months = {(r['employee_id'], r['starts'][:7]) for r in rows
              if cadence(r) == 'monthly' and not r['waived']}
    for row in rows:
        describe(row, now)
        key = row['employee_id'], row['quarter']
        periods[key] = row['lane']
        if row['waived']:
            continue
        expected[key] += 1
        if row['state'] == 'acknowledged':
            reviewed[key] += 1
            covered = cadence(row) == 'weekly' and any(
                (row['employee_id'], row[date_key][:7]) in months for date_key in ('starts', 'ends'))
            if not covered:
                reviews[key].append(row['evidence'])
        elif row['state'] in ('submitted', 'returned'):
            pending[key] += 1
        if row['credit'] is not None:
            key = row['employee_id'], row['deadline_quarter']
            deadlines[key].append(row)
            periods[key] = row['lane']
    # Deadlines belong to one employee and one quarter, independent of every
    # weekly/monthly review. Never award points for a module without a due date.
    lanes = {r['employee_id']:r['lane'] for r in rows}
    modules = defaultdict(list)
    for employee, item in training_items(training, now):
        if employee not in lanes:
            continue
        key = employee, quarter(datetime.fromisoformat(item['due_date']))
        modules[key].append(item)
        periods[key] = lanes[employee]
    results = []
    for key, lane in periods.items():
        total_weight, value, measures = 0, Decimal(0), []
        current = key[1] >= '2027 Q1'
        rubric = definitions_192 if current and definitions_192 else definitions
        for rule in rubric[lane]['measures']:
            # A week spanning the effective date may carry the earlier rubric.
            cases = [e[rule['key']] for e in reviews[key] if rule['key'] in e]
            passed = sum(c['passed'] for c in cases)
            eligible = sum(c['eligible'] for c in cases)
            rate = None
            if eligible:
                rate = Decimal(passed)*100/eligible
                weight = Decimal(str(rule['weight']))
                total_weight += weight
                value += weight * rate
            measures.append(dict(rule, passed=passed, eligible=eligible, rate=rounded(rate) if eligible else None))
        role = value / total_weight if total_weight else None
        due = deadlines[key]
        points = sum(Decimal(x['credit']) for x in due)*5/len(due) if due else None
        courses = training_summary(modules[key])
        # If no training or reporting obligations have fallen due, their unused
        # weight stays with role performance. Never grade a missing role as zero.
        training_points = Decimal(10)*courses['on_time']/courses['due'] if courses['due'] else None
        role_max = 100 - (10 if training_points is not None else 0) - (5 if points is not None else 0)
        role_points = role*role_max/100 if role is not None else None
        total = role_points + (points or 0) + (training_points or 0) if role is not None else None
        provisional = key[1] >= quarter(now) or reviewed[key] < expected[key] or any(
            r['employee_id'] == key[0] and r['deadline_quarter'] == key[1] and not r['waived']
            and r['credit'] is None for r in rows)
        results.append(dict(reviewed=reviewed[key], expected=expected[key], weight_covered=rounded(total_weight),
            role_max=role_max, role_points=rounded(role_points) if role_points is not None else None,
            provisional=provisional, rating=rating(rounded(total)) if total is not None and not provisional else None,
            employee_id=key[0], quarter=key[1], measures=measures,
            role_score=rounded(role) if role is not None else None,
            report_points=rounded(points) if points is not None else None,
            total=rounded(total) if total is not None else None,
            due=len(due), pending_review=pending[key],
            on_time=sum(r['status']=='On time' for r in due),
            late=sum(r['status']=='Late' for r in due),
            missed=sum(r['status'] in ('Overdue','Missed') for r in due)))
        if current:
            results[-1]['training'] = courses
    return results


def report_pdf(data):
    from reportlab.lib import colors
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.pagesizes import letter
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.platypus import SimpleDocTemplate, Paragraph, Table, TableStyle
    from branding import draw_logo

    for font, suffix in [('Report184', ''), ('Report184B', '-Bold')]:
        if font not in pdfmetrics.getRegisteredFontNames():
            pdfmetrics.registerFont(TTFont(font, str(Path(__file__).parent/'fonts'/('DejaVuSans'+suffix+'.ttf'))))
    out = BytesIO()
    row = data['report']
    defs = data['definitions'][row['lane']]
    person = next(p['label'] for p in data['people'] if p['employee_id']==row['employee_id'])
    title = cadence(row).title()+' staff report'
    doc = SimpleDocTemplate(out,pagesize=letter,leftMargin=40,rightMargin=40,topMargin=84,bottomMargin=50,
                            title=title,author='Custom U')
    red, navy = '#a71933', '#192e41'
    story = []

    def block(text, size=10, bold=False, colour=navy, before=0, after=5, keep=False):
        style = ParagraphStyle('text',fontName='Report184B' if bold else 'Report184',fontSize=size,
                    leading=size*1.38, textColor=colors.HexColor(colour), spaceBefore=before,
                    spaceAfter=after,keepWithNext=keep,splitLongWords=True)
        return Paragraph(escape(''.join(x for x in str(text) if x in '\n\t' or ord(x)>=32)).replace('\n','<br/>'),style)

    def heading(text):
        story.append(block(text,13,True,red,10,5,True))

    def grid(head, rows, widths):
        body=[[block(v,8.5,True,'#ffffff',after=0) for v in head]]
        body.extend([[block(v,8.5,after=0) for v in values] for values in rows])
        table=Table(body,colWidths=widths,repeatRows=1,hAlign='LEFT')
        table.setStyle(TableStyle([('BACKGROUND',(0,0),(-1,0),colors.HexColor(navy)),
            ('ROWBACKGROUNDS',(0,1),(-1,-1),[colors.HexColor('#f1f5f8'),colors.white]),
            ('VALIGN',(0,0),(-1,-1),'TOP'),('TOPPADDING',(0,0),(-1,-1),5),('BOTTOMPADDING',(0,0),(-1,-1),5)]))
        story.append(table)

    def printable(iso):
        return local(iso).strftime('%d %b %Y, %I:%M %p') if iso else 'Pending'

    def page(c, doc):
        c.saveState()
        draw_logo(c,40,755,93)
        c.setFont('Report184B',9)
        c.setFillColor(colors.HexColor(navy))
        c.drawRightString(572,740,'PRIVATE    /    STAFF REPORTS')
        c.setStrokeColor(colors.HexColor(red))
        c.line(40,722,572,722)
        c.setFont('Report184',8)
        c.drawString(40,27,'Confidential    •    Nassau time    •    Performance review only')
        c.drawRightString(572,27,'Page '+str(doc.page))
        c.restoreState()

    story += [block(title,20,True),block(person+'    /    '+row['starts']+' to '+row['ends'],11,True),
        block(row['state'].title()+'   •   '+row['status']+'   •   Version '+str(row['version'])),
        block('Due '+printable(row['due_at'])+'    |    First complete submission   '+printable(row['first_submitted_at']),9)]
    if row['credit'] is not None:
        story.append(block(f"Reporting credit   {row['credit']} / 1   •   {row['deadline_quarter']}"))
    if row.get('note'):
        story.append(block('Manager note   '+row['note'],10,False,red))
    heading(('Urgent   /   ' if row['urgent'] else '')+'Decisions needed')
    story.append(block(row['decision'] or 'No decision recorded.'))
    for group in row['metrics']['groups']:
        heading(group['title'])
        grid(['Measure','Value','Context'],[(i['label'],i['value'],i.get('hint','')) for i in group['items']],[165,115,240])
    for f in defs['fields']:
        if f['key']!='decision':
            story.append(block(f['label'],10,True,navy,8,3,True))
            story.append(block(row['fields'].get(f['key']) or 'Pending'))
    if row['entries']:
        heading('Issues, feedback and estimated losses')
        for e in row['entries']:
            amt='    B$'+format(Decimal(e['cost']),',.2f') if e.get('cost') else ''
            story.extend([block(e['reference']+'   /   '+e['category']+amt,10,True,keep=True),
                block(e['cause']),block('Next step   '+e['action'])])
    heading('KPI evidence   /   '+row['quarter'])
    measures=[]
    for m in defs['measures']:
        counts=row['evidence'].get(m['key'])
        eligible=counts['eligible'] if counts else 0
        result=(str(counts['passed'])+' of '+str(eligible)) if counts else 'Pending'
        rate=f"{100*counts['passed']/eligible:.1f}%" if eligible else '—'
        measures.append([m['label'],str(m['weight'])+'%',str(m['target'])+'%',result,rate])
    grid(['Role measure','Weight','Target','Successful','Rate'],measures,[195,65,60,110,90])
    story.append(block('Quarterly results use acknowledged evidence only. Measures without eligible cases are excluded. '
                       'Monthly evidence takes precedence over overlapping weeks. Each required report counts toward the five points for timely reporting.',9,before=8))
    if 'training' in row:
        courses=row['training']
        heading('Training deadlines')
        story.append(block('From January 2027, role performance carries 85 points, on-time training 10 and timely reporting 5. '
                           'Only elapsed, dated training deadlines count, once per quarter of the deadline. '
                           'When no modules are due, the 10 points stay with role performance.',9))
        if courses['items']:
            grid(['Assigned module','Due in Nassau','First pass','Status'],
                 [(item['title'],item['due_date'],printable(item['completed_at']),item['status'])
                  for item in courses['items']],[197,86,143,94])
        else:
            story.append(block('No training deadlines in this period.',9))
    heading('Report history')
    for h in data['history']:
        story.append(block(printable(h['at'])+'   /   '+h['actor']+'   /   '+h['action'].replace('_',' ')+
             ('   /   '+h['note'] if h['note'] else ''),9))
    doc.build(story,onFirstPage=page,onLaterPages=page)
    return out.getvalue()


def install(app,provider,session,enabled,root,failure):
    def rpc(payload):
        rec,me=session()
        if not enabled: raise failure('CUSTOMERS_NOT_ENABLED',409)
        raw=provider.call('/rest/v1/rpc/custom_u_reports_184',rec['token'],{'payload':payload},limit=8*1024*1024)
        response=parse(raw)
        if not isinstance(response,dict): raise failure('INVALID_PROVIDER_RESPONSE')
        if 'error' in response:
            err=response['error']
            raise failure(err,{'ACCESS_DENIED':403,'NOT_FOUND':404,'VERSION_CONFLICT':409,'INVALID_TRANSITION':409}.get(err,400))
        if payload.get('op')=='get':
            row=response['report']
            if (not row['waived'] and row['state']!='acknowledged' and can(me,'jobs.view')
                    and row['starts']<=local(response['now']).date().isoformat()):
                # Use only the report and subject returned by the access-checked RPC.
                args={'op':'evidence','is_test':False,'employee_id':row['employee_id'],
                      'from':row['starts'],'through':row['ends']}
                raw=provider.call('/rest/v1/rpc/custom_u_queue_184',rec['token'],{'p':args},limit=8*1024*1024)
                facts=parse(raw)
                if isinstance(facts,dict) and isinstance(facts.get('data'),list):
                    row['queue_counts']=queue_counts(row,response['now'],facts)
                else:
                    row['queue_unavailable']=True
        after=provider.access(rec['token'])
        if not me.get('user_id') or after.get('user_id')!=me['user_id'] or after.get('role')!=me.get('role') or after.get('permissions')!=me.get('permissions'):
            raise failure('ACCESS_DENIED',403)
        return response

    @app.get('/hr/reports')
    def reports_page():
        return app.response_class((root/'static/staff_reports.html').read_bytes(),mimetype='text/html')

    @app.get('/staff-reports.js')
    def reports_script():
        return app.response_class((root/'static/staff_reports.js').read_bytes(),mimetype='text/javascript')

    @app.get('/api/hr/reports')
    def reports_overview():
        data=rpc({'op':'list'})
        assignments=data.pop('training',[])
        data['scores']=score(data['reports'],data['definitions'],local(data['now']),
                             assignments,data.pop('definitions_192',None))
        data['undated']=[dict(employee_id=a['employee_id'],title=a['title']) for a in assignments
                         if not a.get('due_date') and not a.get('completed_at')]
        for row in data['reports']:
            row.pop('evidence',None)
        return jsonify(data)

    def detail(ident):
        data=rpc({'op':'get','id':str(ident)})
        row=describe(data['report'],local(data['now']))
        assignments=data.pop('training',[])
        if row['starts']>=KPI_START:
            row['training']=training_summary([
                item for employee,item in training_items(assignments,local(data['now']))
                if employee==row['employee_id'] and row['starts']<=item['due_date']<=row['ends']])
        return data

    @app.get('/api/hr/reports/<uuid:ident>')
    def reports_detail(ident):
        return jsonify(detail(ident))

    @app.get('/api/hr/reports/<uuid:ident>/pdf')
    def reports_export(ident):
        data=detail(ident)
        row=data['report']
        name='Custom-U-'+cadence(row)+'-'+row['starts']+'-v'+str(row['version'])+'.pdf'
        return send_file(BytesIO(report_pdf(data)),mimetype='application/pdf',download_name=name,as_attachment=True)

    @app.post('/api/hr/reports')
    def reports_action():
        request.max_content_length=200000
        body=request.get_json()
        if not isinstance(body,dict) or body.get('op') not in ('submit','save','return','acknowledge','extend','waive','restore','open_day','close_day'):
            raise failure('INVALID_REQUEST',400)
        return jsonify(rpc(body))
