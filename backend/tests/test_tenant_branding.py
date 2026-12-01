import os
import sys
import unittest
from jinja2 import Environment, FileSystemLoader, select_autoescape

backend_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from tests.test_residential_modular import (
    format_currency,
    format_currency_no_decimal,
    format_currency_words,
    format_date,
    format_date_v2,
    format_area,
    format_area_sqm,
    format_area_smart,
    format_owners,
    now,
    format_rental_frequency,
    title_address,
    build_mock_report,
)


class MultiTenantBrandingTests(unittest.TestCase):
    def setUp(self):
        templates_dir = os.path.join(backend_dir, 'templates')
        self.env = Environment(
            loader=FileSystemLoader(templates_dir),
            autoescape=select_autoescape(['html', 'xml'])
        )
        self.env.filters['format_currency'] = format_currency
        self.env.filters['format_currency_no_decimal'] = format_currency_no_decimal
        self.env.filters['format_currency_words'] = format_currency_words
        self.env.filters['format_date'] = format_date
        self.env.filters['format_date_v2'] = format_date_v2
        self.env.filters['format_area'] = format_area
        self.env.filters['format_area_sqm'] = format_area_sqm
        self.env.filters['format_area_smart'] = format_area_smart
        self.env.filters['format_owners'] = format_owners
        self.env.filters['now'] = now
        self.env.filters['format_rental_frequency'] = format_rental_frequency
        self.env.filters['title_address'] = title_address

    def test_aap_tenant_branding_isolation(self):
        template = self.env.get_template('residential.html')
        report = build_mock_report('AAP')
        html = template.render(
            valuation_report=report,
            property=report['address'],
            logo_type='AAP',
            logo_url='https://example.com/aap-logo.png',
            page_logo_url='https://example.com/aap-logo.png',
            tamn_page_logo_url=None,
            aap_cover_design_url='https://example.com/aap-design.png',
            now=now
        )
        cover = html.split('<div class="page executive-summary">')[0]
        self.assertIn("AAP VALUATIONS", cover)
        self.assertNotIn("Tamn Property Valuers", cover)
        self.assertNotIn("Commercial Property Valuations (CPV)", cover)
        self.assertIn("AAP Valuations or relied upon any other party", html)
        print("✓ AAP tenant branding fully isolated with zero leaks!")

    def test_tamn_tenant_branding_isolation(self):
        template = self.env.get_template('residential.html')
        report = build_mock_report('TAMN')
        html = template.render(
            valuation_report=report,
            property=report['address'],
            logo_type='TAMN',
            logo_url='https://example.com/tamn-logo.png',
            page_logo_url='https://example.com/tamn-page-logo.png',
            tamn_page_logo_url='https://example.com/tamn-page-logo.png',
            aap_cover_design_url=None,
            now=now
        )
        cover = html.split('<div class="page executive-summary">')[0]
        self.assertIn("Tamn Property Valuers", cover)
        self.assertNotIn("AAP VALUATIONS", cover)
        self.assertNotIn("Commercial Property Valuations (CPV)", cover)
        self.assertIn("TAMN Valuations or relied upon any other party", html)
        print("✓ TAMN tenant branding fully isolated with zero leaks!")

    def test_cpv_tenant_branding_isolation(self):
        template = self.env.get_template('residential.html')
        report = build_mock_report('CPV')
        html = template.render(
            valuation_report=report,
            property=report['address'],
            logo_type='CPV',
            logo_url='https://example.com/cpv-logo.png',
            page_logo_url='https://example.com/cpv-logo.png',
            tamn_page_logo_url=None,
            aap_cover_design_url=None,
            now=now
        )
        cover = html.split('<div class="page executive-summary">')[0]
        self.assertIn("Alliance Australia Property Pty Ltd", cover)
        self.assertNotIn("Commercial Property Valuations (CPV)", cover)
        self.assertNotIn("AAP VALUATIONS", cover)
        self.assertNotIn("Tamn Property Valuers", cover)
        self.assertIn("CPV Valuers or relied upon any other party", html)
        print("✓ CPV tenant branding uses Alliance Australia Property Pty Ltd for cover footer!")

    def test_cpv_unit_uses_alliance_australia_property(self):
        template = self.env.get_template('residential.html')
        report = build_mock_report('CPV', 'Unit', is_unit=True)
        html = template.render(
            valuation_report=report,
            property=report['address'],
            logo_type='CPV',
            logo_url='https://example.com/cpv-logo.png',
            page_logo_url='https://example.com/cpv-logo.png',
            tamn_page_logo_url=None,
            aap_cover_design_url=None,
            now=now
        )
        cover = html.split('<div class="page executive-summary">')[0]
        self.assertIn("Alliance Australia Property Pty Ltd", cover)
        self.assertNotIn("Commercial Property Valuations (CPV)", cover)
        print("✓ CPV unit branding uses Alliance Australia Property Pty Ltd!")

    def test_land_valuation_cpv_branding_isolation(self):
        template = self.env.get_template('smsf.html')
        report = build_mock_report('CPV', 'Vacant Land', is_unit=False)
        report['valuationDetails']['valuationType'] = 'Land Valuation'
        html = template.render(
            valuation_report=report,
            property=report['address'],
            logo_type='CPV',
            logo_url='https://example.com/cpv-logo.png',
            page_logo_url='https://example.com/cpv-logo.png',
            tamn_page_logo_url=None,
            land_value=300000,
            land_value_rounded=300000,
            now=now
        )
        self.assertIn("CPV Valuers or relied upon any other party", html)
        self.assertNotIn("AAP Valuations", html)
        print("✓ CPV Land Valuation branding correctly renders CPV Valuers!")

    def test_land_valuation_aap_and_tamn_branding(self):
        template = self.env.get_template('smsf.html')
        for logo_type, expected in [('AAP', 'AAP Valuations'), ('TAMN', 'TAMN Valuations')]:
            report = build_mock_report(logo_type, 'Vacant Land', is_unit=False)
            report['valuationDetails']['valuationType'] = 'Land Valuation'
            html = template.render(
                valuation_report=report,
                property=report['address'],
                logo_type=logo_type,
                logo_url=f'https://example.com/{logo_type.lower()}-logo.png',
                page_logo_url=f'https://example.com/{logo_type.lower()}-logo.png',
                tamn_page_logo_url=f'https://example.com/{logo_type.lower()}-logo.png',
                land_value=300000,
                land_value_rounded=300000,
                now=now
            )
            self.assertIn(f"{expected} or relied upon any other party", html)
        print("✓ AAP and TAMN Land Valuation branding correctly renders respective company names!")


if __name__ == '__main__':
    unittest.main()
