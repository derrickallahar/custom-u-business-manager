"""Conservative live attachment type and size checks; downloads remain forced attachments."""
from pathlib import PurePath
from PIL import Image
from io import BytesIO
from zipfile import ZipFile, BadZipFile
import warnings

def valid(name, data):
    ext=PurePath(name).suffix.lower()
    images={'.png':{'PNG'},'.gif':{'GIF'},'.jpg':{'JPEG'},'.jpeg':{'JPEG'},'.webp':{'WEBP'},'.tif':{'TIFF'},'.tiff':{'TIFF'}}
    if ext in images:
        try:
            with warnings.catch_warnings():
                warnings.simplefilter('error',Image.DecompressionBombWarning)
                with Image.open(BytesIO(data),formats=list(images[ext])) as im:
                    if im.format not in images[ext] or im.width*im.height>42000000:return False
                    im.verify()
            return True
        except (OSError,ValueError,SyntaxError,Image.DecompressionBombError,Image.DecompressionBombWarning):return False
    if ext in ('.docx','.xlsx'):
        expected='word/document.xml' if ext=='.docx' else 'xl/workbook.xml'
        try:
            with ZipFile(BytesIO(data)) as z:
                entries=z.infolist()
                names={x.filename for x in entries}
                return (len(entries)<3000 and sum(x.file_size for x in entries)<65*1024*1024
                  and '[Content_Types].xml' in names and expected in names
                  and not any('vbaproject' in n.casefold() or '/embeddings/' in n.casefold() or n.startswith('/') or '..' in n.split('/') for n in names))
        except (BadZipFile,ValueError,RuntimeError):return False
    if ext=='.pdf':return data.startswith(b'%PDF-') and b'%%EOF' in data[-2048:]
    if ext in ('.txt','.csv'):
        try:return '\x00' not in data.decode('utf-8-sig')
        except UnicodeDecodeError:return False
    if ext in ('.mp4','.mov'):return len(data)>=16 and data[4:8]==b'ftyp'
    if ext=='.wav':return len(data)>=12 and data[:4]==b'RIFF' and data[8:12]==b'WAVE'
    if ext=='.mp3':return len(data)>12 and (data[:3]==b'ID3' or (data[0]==255 and data[1]&224==224))
    return False
