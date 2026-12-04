"""Validate and normalize separate odometer evidence before private storage."""
import base64
import binascii
import hashlib
from dataclasses import dataclass
from io import BytesIO
import warnings
from PIL import Image, ImageOps, UnidentifiedImageError

MAX_SIZE = 5 * 1024 * 1024
MAX_PIXELS = 20_000_000
MAX_EDGE = 2400
FORMATS = ['JPEG', 'PNG', 'WEBP']

@dataclass(frozen=True)
class Photo:
    data: bytes
    sha256: str

def from_json(value):
    if not isinstance(value, str) or len(value) > 4 * ((MAX_SIZE + 2) // 3):
        raise ValueError('Choose a JPEG, PNG or WebP image up to 5 MiB.')
    try:
        data = base64.b64decode(value, validate=True)
    except (ValueError, binascii.Error):
        raise ValueError('The photo could not be read.') from None
    if not 0 < len(data) <= MAX_SIZE:
        raise ValueError('Choose an image up to 5 MiB.')
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('error', Image.DecompressionBombWarning)
            with Image.open(BytesIO(data), formats=FORMATS) as probe:
                if probe.width * probe.height > MAX_PIXELS or getattr(probe, 'n_frames', 1) != 1:
                    raise ValueError('Choose a single photo under 20 megapixels.')
                probe.verify()
            with Image.open(BytesIO(data), formats=FORMATS) as image:
                image.load()
                clean = ImageOps.exif_transpose(image).convert('RGB')
                clean.thumbnail((MAX_EDGE, MAX_EDGE), Image.Resampling.LANCZOS)
                # Save pixels to a fresh buffer, without original GPS, comments or metadata.
                clean.info.clear()
                out = BytesIO()
                clean.save(out, format='JPEG', quality=92, optimize=True)
    except (UnidentifiedImageError, OSError, SyntaxError, Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise ValueError('The photo could not be read. Use JPEG, PNG or WebP.') from None
    raw = out.getvalue()
    if len(raw) > 1200000:
        raise ValueError('The prepared photo is too large.')
    return Photo(raw, hashlib.sha256(raw).hexdigest())

def pair(opening, closing):
    a, b = from_json(opening), from_json(closing)
    if a.sha256 == b.sha256:
        raise ValueError('Use two different photos: one at the start and one at the end.')
    return a, b
