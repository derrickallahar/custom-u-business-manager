"""Build a downloadable staging client; embeds only the staging publishable key."""
import base64,json,sys,re
from pathlib import Path
root=Path(__file__).resolve().parents[2]
html=(root/'production_history/static/payroll.html').read_text()
script=(root/'production_history/static/payroll.js').read_text()
logo=base64.b64encode((root/'production_history/static/brand/custom-u-logo.png').read_bytes()).decode()
html=html.replace('/workspace-assets/brand/custom-u-logo.png','data:image/png;base64,'+logo)
html=html.replace('<p id="status"','<p class="notice">STAGING PREVIEW · Fictional employees only · Production unchanged</p><p id="status"')
html=html.replace('<section id="login" class="card"><h2>Payroll &amp; payslips</h2><p>Use your Business Manager account. <a href="/">Sign in from the dashboard</a>.</p></section>',
'''<section id="login" class="card"><h2>Fictional staging sign-in</h2><form id="stage-login"><label>Account<select id="stage-account"><option value="admin148">Administrator</option><option value="payroll148">Payroll reviewer</option><option value="hr148">HR manager only</option><option value="alex148">Alex — employee</option><option value="other148">Other employee</option></select></label><label>Staging password<input type="password" id="stage-password" required></label><button class="primary">Sign in to staging</button></form><p>Use the password in the accompanying preview guide. No real employee data is loaded.</p></section>''')
html=html.replace('</style>','[data-tab="backup"]{display:none!important}</style>')
html=re.sub(r'<script src="/(?!payroll\.js)[^"]+"></script>','',html)
html=re.sub(r'<link rel="stylesheet" href="/[^"]+">','',html)
script=script.replace("async function pdf(runId,download=false){", "async function pdf(runId,download=false){return window.stagePDF(runId,download);/*")
script=script.replace("async function privatePrint(runId){", "*/}\nasync function privatePrint(runId){return window.stagePrint(runId);/*")
script=script.replace("function clear(){", "*/}\nfunction clear(){")
script=script.replace('boot();\n})();',"window.addEventListener('customu-staging-login',boot);\n})();")
adapter=(root/'staging/payroll148/preview_adapter.js').read_text()
html=html.replace('<script src="/payroll.js?v=148"></script>','<script>'+adapter.replace('</script','<\\/script')+'</script><script>'+script.replace('</script','<\\/script')+'</script>')
out=Path(sys.argv[1]);out.parent.mkdir(parents=True,exist_ok=True);out.write_text(html);print(out)
