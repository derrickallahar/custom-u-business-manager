"""Ink-based pricing for the existing UV Printing product. No document writes."""
import re

from area_pricing import decimal_text, half_up, money, scaled
from pricing_rules import pricing_valid


PRODUCT_ID = '19524cf7-9382-5547-a6e0-8e0ccbc302b1'
SETUP_FEES = ('0', '10', '25', '50')
RETAIL_MINIMUM = 50  # cents
# Multipliers in tenths, from the ink calculator's volume bands.
TIERS = ((100, 16), (50, 20), (10, 25), (1, 30))
FIELDS = {'product_id', 'version', 'source_version', 'pieces', 'ml_per_item',
          'cost_per_ml', 'setup_fee', 'width', 'height', 'dimension_unit'}


def uses_ink(product):
    # The standard catalogue holds the minimum selling price per Print.
    # A square-foot configuration remains an ordinary area product.
    data = product.get('data') or {}
    return (product.get('id') == PRODUCT_ID and data.get('unit') == 'Print'
            and (data.get('pricing') or {}).get('mode') == 'fixed')


def staff_product(result):
    """Add transient controls to the authenticated detail only, never to data."""
    product = result.get('data')
    if not isinstance(product, dict) or product.get('id') != PRODUCT_ID:
        return result
    source = result.get('supplier') or {}
    supplier = source.get('data') or {}
    settings = {
        'enabled': uses_ink(product),
        'setup_fees': SETUP_FEES,
        'retail_minimum': money(RETAIL_MINIMUM),
        'source_version': source.get('version', 0),
        'cost_per_ml': supplier.get('cost', '') if supplier.get('currency') == 'BSD' else ''
    }
    return {**result, 'data': {**product, 'uv_pricing': settings}}


def positive(raw, places, maximum, error):
    if isinstance(raw, str) and raw.startswith('.'):
        raw = '0' + raw
    value = scaled(raw, places, maximum, error)
    if value <= 0:
        raise ValueError(error)
    return value


def size_text(body):
    w, h, unit = body['width'], body['height'], body['dimension_unit']
    if unit not in ('in', 'ft'):
        raise ValueError('INVALID_UV_SIZE')
    if w == h == '':
        return ''
    width = positive(w, 3, 100000, 'INVALID_UV_SIZE')
    height = positive(h, 3, 100000, 'INVALID_UV_SIZE')
    return f'Print size: {decimal_text(width, 3)} × {decimal_text(height, 3)} {unit}'


def calculate(body, product, source=None):
    if not isinstance(body, dict) or set(body) != FIELDS:
        raise ValueError('INVALID_PRICING_REQUEST')
    if (not isinstance(product, dict) or not uses_ink(product) or body['product_id'] != PRODUCT_ID
            or product.get('active') is not True or type(product.get('version')) is not int
            or product['version'] < 1 or not pricing_valid(product['data'], True)):
        raise ValueError('PRICING_UNAVAILABLE')
    if (type(body['version']) is not int or body['version'] != product['version']
            or type(body['source_version']) is not int
            or body['source_version'] != (source or {}).get('version', 0)):
        raise ValueError('PRICING_CHANGED')
    qty = body['pieces']
    if not isinstance(qty, str) or not re.fullmatch(r'[1-9][0-9]{0,6}', qty) or int(qty) > 1000000:
        raise ValueError('INVALID_PRICING_QUANTITY')
    count = int(qty)
    if body['setup_fee'] not in SETUP_FEES:
        raise ValueError('INVALID_UV_SETUP')
    fee = int(body['setup_fee']) * 100
    size = size_text(body)
    volume = positive(body['ml_per_item'], 4, 100000, 'INVALID_UV_USAGE')
    cost = positive(body['cost_per_ml'], 4, 1000000, 'INVALID_UV_COST')
    data = product['data']
    minimum = scaled(data['unit_price'], 2, 1000000, 'PRICING_UNAVAILABLE')
    if count < 10:
        minimum = max(minimum, RETAIL_MINIMUM)
    multiplier = next(rate for threshold, rate in TIERS if count >= threshold)
    # Four places each for mL and cost, one for multiplier, converted to cents.
    # Round once per printed item so the displayed price always extends exactly.
    computed = half_up(volume * cost * multiplier, 10**7)
    order_floor = scaled(data['pricing']['minimum'], 2, 1000000, 'PRICING_UNAVAILABLE')
    each = max(minimum, computed, (order_floor + count - 1) // count)
    printing = each * count
    net = printing + fee
    if not 1 <= net <= 100000000:
        raise ValueError('INVALID_PRICING_TOTAL')
    rate = scaled(data['vat_rate'], 2, 100, 'PRICING_UNAVAILABLE')
    vat = half_up(printing * rate, 10000) + half_up(fee * rate, 10000)
    description = '\n'.join(x for x in (data['name'], data['description'], size) if x)
    if len(description) > 1000:
        raise ValueError('PRICING_DESCRIPTION_TOO_LONG')
    # Only these regular document lines can leave the staff calculator.
    common = {'discount_percent': '0', 'vat_rate': data['vat_rate']}
    lines = [{**common, 'description': description, 'quantity': qty, 'unit': 'Each',
              'unit_price': money(each), 'finish': data['finish'], 'placement': data['placement']}]
    if fee:
        lines.append({**common, 'description': 'UV Printing setup fee', 'quantity': '1',
                      'unit': 'Job', 'unit_price': money(fee), 'finish': '', 'placement': ''})
    return {'product_id': PRODUCT_ID, 'version': product['version'], 'lines': lines,
            'net_cents': net, 'vat_cents': vat, 'total_cents': net + vat,
            'total_ml': decimal_text(count * volume, 4),
            'multiplier': decimal_text(multiplier, 1), 'minimum_applied': each > computed}
