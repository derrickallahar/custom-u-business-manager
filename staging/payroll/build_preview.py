"""Build private downloadable staging HTML; only the public API key is embedded."""
import base64,json,sys
from pathlib import Path
root=Path(__file__).resolve().parents[2]
config=json.loads((root/'staging/payroll/config.json').read_text())
assert config['url']=='https://vgzvihrimfalvdfqpvuk.supabase.co'
html=(root/'staging/payroll/web/index.html').read_text()
js=(root/'staging/payroll/web/app.js').read_text()
logo=base64.b64encode((root/'production_history/static/brand/custom-u-logo.png').read_bytes()).decode()
html=html.replace('id="logo"','id="logo" src="data:image/png;base64,'+logo+'"')
script='window.CustomUPayrollStaging='+json.dumps(config)+';\n'+js
html=html.replace('<script src="app.js"></script>','<script>'+script.replace('</script','<\\/script')+'</script>')
out=Path(sys.argv[1]);out.parent.mkdir(parents=True,exist_ok=True);out.write_text(html)
print('Built',out)
