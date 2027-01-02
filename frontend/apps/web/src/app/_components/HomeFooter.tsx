import Link from 'next/link';
import { PantopusLockup } from '@/components/brand/PantopusMark';
import { FOOTER_COLUMNS, HOME_FOOTER_COLUMNS } from '@/lib/site/footerLinks';
import home from './home.module.css';
import styles from './homeShell.module.css';

// The footer under the homepage and the public pillar, topic and guide pages (app/(public)/layout.tsx).
//
// - `home`, the redesigned homepage (docs/product/homepage-redesign/DESIGN.md, section 3.2, Section 9): solid space
//   glass so every link stays crisp over the Earth, four short columns (HOME_FOOTER_COLUMNS, one link to all the
//   guides), and the credit for the Earth's pictures.
// - `site`, every other page that draws it: unchanged, every section and guide (FOOTER_COLUMNS), so their links stay
//   as they are.
export default function HomeFooter({ variant = 'site' }: { variant?: 'home' | 'site' }) {
  if (variant === 'site') {
    return (
      <footer className={home.footer}>
        <div className={home.footerInner}>
          <div className={home.footerBrand}>
            <Link className={home.brand} href="/#top" aria-label="Pantopus, back to the top">
              <PantopusLockup size={21} variant="reverse" />
            </Link>
            <span>Real life, connected.</span>
            <span>© 2026 Pantopus, Inc.</span>
          </div>
          <nav className={home.footerCols} aria-label="Footer">
            {FOOTER_COLUMNS.map((col) => (
              <div key={col.head} className={home.footerCol}>
                <span className={home.footerHead}>{col.head}</span>
                {col.links.map((l) => (
                  <Link key={l.href} href={l.href}>{l.label}</Link>
                ))}
              </div>
            ))}
          </nav>
        </div>
      </footer>
    );
  }

  return (
    <footer className={styles.footer}>
      <div className={styles.footerGrid}>
        <div className={styles.footerBrand}>
          <Link className={styles.brand} href="/#top" aria-label="Pantopus, back to the top">
            <PantopusLockup size={21} variant="reverse" />
          </Link>
          <span>Real people. Real places. Get things done.</span>
          <span>© 2026 Pantopus, Inc.</span>
          <span className={styles.credit}>
            Earth imagery: <a href="https://earthobservatory.nasa.gov/" target="_blank" rel="noopener noreferrer">NASA</a>
          </span>
        </div>
        <nav className={styles.footerCols} aria-label="Footer">
          {HOME_FOOTER_COLUMNS.map((col) => (
            <div key={col.head} className={styles.footerCol}>
              <span className={styles.footerHead}>{col.head}</span>
              {col.links.map((l) => (
                <Link key={l.href} href={l.href}>{l.label}</Link>
              ))}
            </div>
          ))}
        </nav>
      </div>
    </footer>
  );
}
