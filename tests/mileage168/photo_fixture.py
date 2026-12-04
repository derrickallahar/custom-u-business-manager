import base64, unittest
from io import BytesIO
from PIL import Image, ImageDraw
from mileage_photo import pair, from_json, MAX_SIZE

def encoded(raw): return base64.b64encode(raw).decode()
def fixture(reading):
    img = Image.new('RGB', (400, 180), '#111111')
    ImageDraw.Draw(img).text((20, 60), f'TEST ODOMETER {reading} km', fill='white')
    exif = Image.Exif()
    exif[0x010E] = 'Private thumbnail metadata'
    f = BytesIO()
    img.save(f, 'JPEG', exif=exif)
    return encoded(f.getvalue())

class PhotoEvidence(unittest.TestCase):
    def test_distinct_fixtures_and_metadata_removed(self):
        a, b = pair(fixture(1000), fixture(1020))
        self.assertNotEqual(a.sha256, b.sha256)
        for photo in (a, b):
            with Image.open(BytesIO(photo.data)) as img:
                self.assertEqual(img.format, 'JPEG')
                self.assertEqual(len(img.getexif()), 0)
    def test_reject_duplicate(self):
        photo = fixture(1000)
        with self.assertRaises(ValueError):
            pair(photo, photo)
    def test_reject_unreadable_missing_and_oversize(self):
        a = fixture(1000)
        for invalid in ('', '!!!!', encoded(b'<svg/>'), a[:400], encoded(b'x'*(MAX_SIZE+1))):
            with self.subTest(size=len(invalid)), self.assertRaises(ValueError):
                pair(a, invalid)

if __name__ == '__main__':
    unittest.main()
