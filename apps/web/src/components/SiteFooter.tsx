import { AnalyticsChoicesButton } from './AnalyticsConsent';
import Link from 'next/link';
import { departmentLabels, paymentMethodsLine } from '@sleek/shared';
import { getShopMenu } from '@/lib/catalog';
import { businessDetails } from '@/lib/legal';
import { Logo } from './Logo';
import styles from './chrome.module.css';

const columns = [
  {
    title: 'Help',
    links: [
      { label: 'Track an order', href: '/track' },
      { label: 'Returns and refunds', href: '/help#returns' },
      { label: 'Delivery areas', href: '/help#delivery' },
      { label: 'Contact support', href: '/help#contact' },
    ],
  },
  {
    title: 'Trust',
    links: [
      { label: 'Authenticity promise', href: '/help#authenticity' },
      { label: 'Product safety', href: '/help#safety' },
      { label: 'Privacy notice', href: '/privacy' },
      { label: 'Terms of service', href: '/terms' },
      { label: 'Cookie policy', href: '/cookies' },
    ],
  },
];

export async function SiteFooter() {
  const { departments } = await getShopMenu();
  const shop = {
    title: 'Shop',
    links: [
      { label: 'All products', href: '/shop' },
      ...departments.map((department) => ({ label: departmentLabels[department], href: `/shop/${department}` })),
      ...(departments.includes('beauty') ? [{ label: 'Skin type finder', href: '/skin-finder' }] : []),
    ],
  };
  const business = businessDetails();
  // Who runs the store, when the company details are set (the terms and privacy notice use the same ones).
  const operator = [business.name, business.address].filter(Boolean).join(', ');
  return (
    <footer className={styles.footer}>
      <div className={`container ${styles.footerMain}`}>
        <div className={styles.footerBrand}>
          <span className={styles.footerKicker}>The thoughtful way to shop</span>
          <Logo size={30} />
          <span className={styles.footerBlurb}>
            Everyday essentials for the whole family, delivered across Accra.
          </span>
        </div>
        <div className={styles.footerLinks}>
          {[shop, ...columns].map((col) => (
            <nav key={col.title} aria-label={col.title} className={styles.footerCol}>
              <strong>{col.title}</strong>
              {col.links.map((link) => (
                <Link key={link.label} href={link.href}>
                  {link.label}
                </Link>
              ))}
            </nav>
          ))}
        </div>
        <span className={styles.footerPayments}>
          <strong>Pay securely</strong>
          <span>{paymentMethodsLine}</span>
        </span>
      </div>
      <div className={styles.footerBottom}>
        <div className={`container ${styles.footerBottomInner}`}>
          <span className={styles.footerCopyright}>
            © 2026 Sleek Connect Store. All rights reserved.
            {operator ? ` Operated by ${operator}.` : ''}
          </span>
          <AnalyticsChoicesButton />
          <span className={styles.footerCredit}>
            Developed by:{' '}
            <a href="https://www.ecstasytechnologies.com" target="_blank" rel="noopener">
              Ecstasy Technologies
            </a>
          </span>
        </div>
      </div>
    </footer>
  );
}
