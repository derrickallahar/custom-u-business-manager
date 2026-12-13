"""Produce the portable test workbench from the very same front end as /studio."""
from pathlib import Path
import sys

assets = Path(__file__).resolve().parents[2]/"static"/"studio"
def load(name):
    return (assets/name).read_text(encoding='utf8')

def build():
    html=load('index.html').replace('data-mode="hosted"', 'data-mode="offline"')
    html=html.replace('<link rel="stylesheet" href="/studio/studio.css">',
        """<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><style id="style-bundle">"""+load('studio.css')+"</style>")
    scripts=[]
    for f in ('models.js','catalogue.js','studio.js'):
        html=html.replace('<script defer src="/studio/'+f+'"></script>', '')
        scripts.append('<script>'+load(f)+'</script>')
    return html.replace('<!--BRAND-->',load('brand.svg')).replace('</body></html>', ''.join(scripts)+'</body></html>')

if __name__=='__main__':
    Path(sys.argv[1]).write_text(build(), encoding='utf8')
