"""Decode printable label sheets offline with fictional records only."""
from pathlib import Path
import sys
import unittest

import fitz
from PIL import Image
import zxingcpp

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'production_history'))
from inventory_labels import render, render_batch


def sample(n, test=False):
    return dict(
        id=f'00000000-0188-4000-8000-{n:012d}', is_test=test,
        barcode=f'CU-{"T" if test else "S"}-{n:08d}',
        data=dict(name='Sample <product> & stock', variant=f'Blue > {n} & Large',
                  location='Sample rack', unit='each', notes='Private notes'))


class LabelSheets(unittest.TestCase):
    def decode(self, page, slot=None):
        if slot is None:
            rect = page.rect
        else:
            x, y = 36 + 288*(slot % 2), 36 + 72*(slot // 2)
            rect = fitz.Rect(x, y, x+216, y+72)
        pix = page.get_pixmap(dpi=300, clip=rect)
        self.assertEqual((pix.width, pix.height), (900, 300))
        scan = zxingcpp.read_barcode(Image.frombytes('RGB', (900, 300), pix.samples))
        self.assertIsNotNone(scan)
        self.assertEqual(scan.format, zxingcpp.BarcodeFormat.Code128)
        return scan.text

    def test_every_position_and_page_break(self):
        # Nonsequential selection order, two full pages and one partial sheet.
        rows = [sample(n) for n in range(163, 120, -1)]
        rows[0]['data'].update(name='Wide sample ' * 13, variant='Silk & cotton · XL')
        rows[20]['data'].update(variant='White ' + 'W'*96 + ' 4XL', location='W'*120)
        rows[40]['data'].update(variant='', location='')
        with fitz.open(stream=render_batch(rows), filetype='pdf') as doc:
            self.assertEqual(len(doc), 3)
            for page in doc:
                self.assertEqual(tuple(page.rect), (0, 0, 612, 792))
                self.assertNotIn('Private notes', page.get_text())
                for slot, row in enumerate(rows[page.number*20:page.number*20+20]):
                    self.assertEqual(self.decode(page, slot), row['barcode'])
            self.assertIn('Silk & cotton · XL', doc[0].get_text())
            self.assertIn('White', doc[1].get_text())
            self.assertIn('4XL', doc[1].get_text())
            self.assertIn('Stock · each', doc[2].get_text())
            self.assertEqual(doc[2].get_text().count('CU-S-'), 3)

    def test_existing_single_and_repeated_prints(self):
        row = sample(5, test=True)
        with fitz.open(stream=render(row), filetype='pdf') as doc:
            self.assertEqual(len(doc), 1)
            self.assertEqual(self.decode(doc[0]), row['barcode'])
            self.assertIn(' · TEST', doc[0].get_text())
        with fitz.open(stream=render(row, 21, 'sheet'), filetype='pdf') as doc:
            self.assertEqual(len(doc), 2)
            self.assertEqual(self.decode(doc[0], 19), row['barcode'])
            self.assertEqual(self.decode(doc[1], 0), row['barcode'])

    def test_boundaries_and_duplicates(self):
        rows = [sample(n, test=True) for n in range(1, 102)]
        for n in (1, 20, 21, 100):
            with fitz.open(stream=render_batch(rows[:n]), filetype='pdf') as doc:
                self.assertEqual(len(doc), (n+19)//20)
                self.assertEqual(self.decode(doc[-1], (n-1) % 20), rows[n-1]['barcode'])
                self.assertIn(' · TEST', doc[0].get_text())
        for bad in ([], None, rows, [rows[0], rows[0]],
                    [rows[0], dict(rows[1], barcode=rows[0]['barcode'])],
                    [rows[0], dict(rows[1], id=rows[0]['id'])]):
            with self.assertRaisesRegex(ValueError, 'INVALID_LABEL_REQUEST'):
                render_batch(bad)


if __name__ == '__main__':
    unittest.main()
