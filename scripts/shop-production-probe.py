"""Read-only Shop V3.1 acceptance. Run with python3 scripts/shop-production-probe.py.

Each GET is performed once. Keep the JSON lines for correlation with Cloudflare.
Never log product data, cookies, or arbitrary response headers.
"""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
import re
import subprocess
import sys
from xml.etree import ElementTree

SHOP = 'https://shop.amphon.co.th'
API = 'https://amphon-product-images.noteroru2.workers.dev/store/products'
PAGES = ['google-merchant.xml', 'sitemap-products.xml', 'sitemap-categories.xml',
         'specs/', 'collections/notebooks-for-study/', 'notebooks/', 'macbooks/',
         'sitemap-specs.xml', 'sitemap.xml']


def get(url):
    if not (url.startswith(SHOP + '/') or url.startswith(API + '?')):
        raise ValueError('Unexpected host or path')
    started = datetime.now(timezone.utc)
    data = {'utc': started.isoformat(), 'url': url}
    # No redirects, curlrc, implicit retries or TLS overrides.
    result = subprocess.run([
        'curl', '-q', '-sS', '--connect-timeout', '10', '--max-time', '35',
        '--write-out', r'\n%{http_code}|%{http_connect}|%{time_total}|%header{cf-ray}|%header{retry-after}|%header{server}',
        url], capture_output=True)
    body, _, fields = result.stdout.rpartition(b'\n')
    parts = fields.decode(errors='replace').split('|')
    data['curl_exit'] = result.returncode
    data.update(zip(['http', 'proxy_connect', 'seconds', 'cf_ray', 'retry_after', 'server'],
                    [v[:96] for v in parts]))
    ok = result.returncode == 0 and data.get('http') == '200' and bool(body)
    print(json.dumps(dict(data, ok=ok)), flush=True)
    if not ok:
        raise RuntimeError('First attempt failed: ' + url)
    return body.decode()


def require(condition, detail):
    if not condition:
        raise ValueError(detail)


def main():
    urls = [SHOP + '/' + path for path in PAGES]
    urls += [API + '?availability=all&limit=100&offset=' + str(n) for n in (0, 100, 200)]
    with ThreadPoolExecutor(max_workers=2) as pool:
        # Collect every URL's result even if one fails, without retrying.
        checks = [pool.submit(get, url) for url in urls]
    pages = [task.result() for task in checks]
    stock = [json.loads(s) for s in pages[len(PAGES):]]
    while stock[-1]['pagination']['hasMore']:
        offset = len(stock) * 100
        require(offset < 10000, 'Pagination limit exceeded')
        stock.append(json.loads(get(API + '?availability=all&limit=100&offset=' + str(offset))))
    rows = {p['sku']: p for page in stock for p in page['products']}
    require(len(rows) == stock[0]['pagination']['total'], 'Incomplete inventory snapshot')
    items = ElementTree.fromstring(pages[0]).findall('./channel/item')
    links = {e.text for e in ElementTree.fromstring(pages[1]).findall('./{*}url/{*}loc')}
    google = '{http://base.google.com/ns/1.0}'
    expected = {k for k, p in rows.items() if p['status'] == 'published'
                and p['availability'] == 'available' and p['merchantEnabled']
                and p['indexPolicy'] == 'INDEX' and p['price'] > 0
                and any((img.get('url') or '').strip() for img in p['images'])}
    require(len(items) == len(expected) and {i.findtext(google+'id') for i in items} == expected,
            'Merchant SKU mismatch')
    for item in items:
        sku = item.findtext(google+'id')
        require(item.findtext('link') in links and item.findtext(google+'availability') == 'in_stock'
                and item.findtext(google+'price') == f"{rows[sku]['price']:.2f} THB", 'Offer mismatch ' + sku)
    require(all('AMPHON Price Index' in p for p in pages[4:7] if 'class="stock-comparison"' in p and 'พร้อมขาย' in p and 'สินค้าพร้อมขายในหน้านี้ราคาเท่าไร' in p), 'Missing price summary')
    require('SEO governance' not in pages[3], 'Internal text on spec hub')
    for idx in (2, 7, 8):
        root = ElementTree.fromstring(pages[idx])
        require(root.tag.endswith('sitemapindex' if idx == 8 else 'urlset'), 'Invalid sitemap')
        if idx == 7:
            for loc in root.findall('./{*}url/{*}loc'):
                require(loc.text.startswith(SHOP + '/specs/'), 'Unexpected spec URL')
                html = get(loc.text)
                require('name="robots" content="noindex' not in html and 'SEO governance' not in html,
                        'Spec page violates sitemap policy')
    for state, offer in [('available', 'InStock'), ('reserved', 'OutOfStock'), ('out_of_stock', 'SoldOut')]:
        product = next((p for p in rows.values() if p['availability'] == state and p['indexPolicy'] == 'INDEX'
                        and p['price'] > 0 and (state != 'available' or p['sku'] in expected)), None)
        if not product:
            print(json.dumps({'skipped': state, 'reason': 'no eligible sample'}))
            continue
        sku = product['sku']
        url = next((u for u in links if u.endswith('-' + sku.lower() + '/')), None)
        require(url and url.startswith(SHOP + '/p/'), 'Missing product URL ' + sku)
        html = get(url)
        schemas = [json.loads(m) for m in re.findall(r'<script[^>]+type="application/ld\+json"[^>]*>(.*?)</script>', html, re.S)]
        record = next((s for s in schemas if isinstance(s, dict) and s.get('@type') == 'Product'), {})
        require(record.get('sku') == sku and record['offers']['availability'] == 'https://schema.org/' + offer
                and float(record['offers']['price']) == product['price'], 'Schema mismatch ' + sku)
        if state != 'available':
            require('id="add-to-cart"' not in html, 'Unavailable product has cart action')
    print(json.dumps({'pass': True, 'inventory': len(rows), 'feed': len(items), 'sitemap': len(links)}))


if __name__ == '__main__':
    try:
        main()
    except (RuntimeError, ValueError, KeyError, ElementTree.ParseError) as error:
        sys.exit(str(error))
