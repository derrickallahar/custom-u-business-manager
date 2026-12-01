"""Build a single-file, staging-only preview. Contains only a public API key.

Usage: python staging/onboarding143/build_preview.py /absolute/output.html
No passwords or sessions are embedded; the user's test access guide is separate.
"""
import json,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
config=json.loads((ROOT/'staging/onboarding143/config.json').read_text())
assert config['url']=='https://vgzvihrimfalvdfqpvuk.supabase.co'
html=(ROOT/'production_history/static/onboarding.html').read_text()
transport=(ROOT/'staging/onboarding143/preview_transport.js').read_text()
app=(ROOT/'production_history/static/onboarding.js').read_text()
def script(s): return '<script>'+s.replace('</script','<\\/script')+'</script>'
html=html.replace('<script src="/onboarding.js?v=144" defer></script>',script('window.CustomUOnboardingStaging='+json.dumps(config)+';')+script(transport)+script(app))
html=html.replace('<title>Custom U · Onboarding</title>','<title>Custom U · Onboarding staging preview</title>')
out=Path(sys.argv[1]);out.parent.mkdir(parents=True,exist_ok=True);out.write_text(html)
print('Built staging preview:',out)
