"""Shared interface assets for the existing authenticated application pages."""
from flask import request

PAGES = frozenset(('/priority','/hr/reports','/customer-accounts','/deleted-documents','/proofs','/proof-responses','/quote-responses','/inventory','/', '/customers', '/quotes', '/invoices', '/payments',
    '/credits', '/statements', '/jobs', '/products', '/mockups', '/catalogues',
    '/account', '/hr', '/team', '/staff', '/admin-controls', '/reminders', '/legacy-balances', '/opening-balances',
    '/quotes/carryover', '/customers/import', '/customers/reviewed-import', '/products/csv-import', '/products/bulk-pricing',
    '/artwork', '/email'))

def install(app, root):
    assets = {
        'workspace.css': ('workspace.css', 'text/css'),
        'workspace-shell.js': ('workspace-shell.js', 'text/javascript'),
        'workspace-clock.js': ('workspace-clock.js', 'text/javascript'),
        'admin-notifications.js': ('admin-notifications.js', 'text/javascript'),
        'report-reminders.js': ('report_reminders.js','text/javascript'),
        'training-reminders.js': ('training-reminders.js','text/javascript'),
        'workspace-alerts.js': ('workspace-alerts.js', 'text/javascript'),
        'workspace-alerts.css': ('workspace-alerts.css', 'text/css'),
        'team-chat.js': ('team-chat.js', 'text/javascript'),
        'team-chat.css': ('team-chat.css', 'text/css'),
        'new-page.js': ('new-page.js','text/javascript'),
        'page-navigation.js': ('page-navigation.js','text/javascript'),
        'brand/custom-u-logo.png': ('brand/custom-u-logo.png', 'image/png'),
    }
    @app.get('/<feature>/new')
    def creation_page(feature):
        from flask import abort
        if feature not in ('proofs','quotes','invoices','mockups','catalogues','jobs','customers'):abort(404)
        return app.response_class((root/'static'/(feature+'.html')).read_bytes(),mimetype='text/html')

    @app.get('/workspace-assets/<path:name>')
    def workspace_asset(name):
        from flask import abort
        if name not in assets:
            abort(404)
        filename, mime = assets[name]
        return app.response_class((root / 'static' / filename).read_bytes(), mimetype=mime)

    @app.after_request
    def workspace_layout(response):
        if (request.path in PAGES or request.endpoint in ('training_page','onboarding_page','payroll_page','inventory_page','artwork_page', 'product_detail_page','shopvox_quote_page','shopvox_invoice_page','product_group_page','creation_page')) and response.status_code == 200 and response.mimetype == 'text/html':
            html = response.get_data(as_text=True)
            additions = ('<link rel="stylesheet" href="/workspace-assets/workspace.css?v=185">'
                         '<script src="/workspace-assets/workspace-shell.js?v=186" defer></script>'
                         '<script src="/workspace-assets/workspace-clock.js?v=130" defer></script>'
                         '<script src="/workspace-assets/page-navigation.js?v=132" defer></script>'
                         '<script src="/workspace-assets/new-page.js?v=123" defer></script>'
                         '<link rel="stylesheet" href="/workspace-assets/team-chat.css?v=116.1">'
                         '<script src="/workspace-assets/team-chat.js?v=116.1" defer></script>'
                         '<link rel="stylesheet" href="/workspace-assets/workspace-alerts.css?v=175">'
                         '<script src="/workspace-assets/workspace-alerts.js?v=159" defer></script>'
                         '<script src="/workspace-assets/training-reminders.js?v=180" defer></script>'
                         '<script src="/workspace-assets/report-reminders.js?v=184" defer></script>'
                         '<script src="/team-notifications.js?v=150" defer></script>'
                         '<script src="/quote-response-alerts.js?v=139" defer></script>'
                         '<script src="/proof-response-alerts.js?v=139" defer></script>')
            if request.path=='/':additions+='<script src="/workspace-assets/admin-notifications.js?v=175" defer></script>'
            response.set_data(html.replace('</head>', additions + '</head>', 1))
        return response
