'use client';

// ============================================================
// Section 8, the close, as dawn comes round the Retina Earth (docs/product/homepage-redesign/DESIGN.md, section 3.2):
// one more way in (an address opens its preview on /start, a business name opens the business search), then the app
// (AppDownload: the phone's own store badge on a phone, the QR code that opens /get and both badges on a computer)
// and the film. /get sends computers here (#get-the-app).
// ============================================================

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import AddressAutocomplete, { type SelectedAddress } from '@/components/place/AddressAutocomplete';
import AppDownload from './AppDownload';
import FilmButton from './FilmModal';
import home from './home.module.css';
import styles from './homeShell.module.css';

type Start = 'address' | 'business';

export default function CloseSection() {
  const router = useRouter();
  const [start, setStart] = useState<Start>('address');
  const [addressDraft, setAddressDraft] = useState('');
  const [selected, setSelected] = useState<SelectedAddress | null>(null);
  const [business, setBusiness] = useState('');

  const openAddress = (explicit?: string | null) => {
    const draft = (explicit ?? addressDraft).trim();
    const match = selected && selected.label.trim() === draft ? selected.label : draft;
    router.push(match ? `/start?address=${encodeURIComponent(match)}` : '/start');
  };
  const openBusiness = (e: FormEvent) => {
    e.preventDefault();
    const q = business.trim();
    router.push(q ? `/businesses?q=${encodeURIComponent(q)}` : '/businesses');
  };

  return (
    // The stage turns to dawn as this id comes into view (stage/HomeStage.tsx).
    <section className={styles.close} id="get-the-app" aria-labelledby="close-title">
      <div className={styles.closeBox}>
        <h2 id="close-title" className={styles.closeTitle}>
          <span>Social media gave everyone a feed.</span>Pantopus gives everyone <em>a place.</em>
        </h2>
        <div className={styles.promise}>
          <span>Free to explore</span>
          <span className={styles.promiseDot} aria-hidden="true">·</span>
          <span>You choose what to share</span>
          <span className={styles.promiseDot} aria-hidden="true">·</span>
          <span>Available on web, iPhone and Android</span>
        </div>

        <div className={styles.quickStart}>
          <div className={styles.quickToggle} role="group" aria-label="Start with">
            <button type="button" aria-pressed={start === 'address'} onClick={() => setStart('address')}>
              An address
            </button>
            <button type="button" aria-pressed={start === 'business'} onClick={() => setStart('business')}>
              A business
            </button>
          </div>
          {start === 'address' ? (
            <div className={styles.inputRow}>
              <div className={home.field}>
                <AddressAutocomplete
                  value={addressDraft}
                  onValueChange={setAddressDraft}
                  showClear
                  ariaLabel="Your address"
                  placeholder="Start with any U.S. address"
                  onSelect={(place) => {
                    setSelected(place);
                    setAddressDraft(place.label);
                    openAddress(place.label);
                  }}
                  onClear={() => setSelected(null)}
                  onSubmit={() => openAddress()}
                />
              </div>
              <button type="button" className={styles.goBtn} onClick={() => openAddress()}>
                See your place
              </button>
            </div>
          ) : (
            <form className={styles.inputRow} onSubmit={openBusiness}>
              <input
                autoCorrect="off"
                type="text"
                className={home.doorInput}
                value={business}
                onChange={(e) => setBusiness(e.target.value)}
                placeholder="Business name or license number"
                aria-label="Business name or license number"
                maxLength={100}
              />
              <button type="submit" className={styles.goBtn}>
                Check record
              </button>
            </form>
          )}
        </div>

        <div className={styles.closeActions}>
          <AppDownload variant="close" />
          <FilmButton look="ghost" />
        </div>
        <a
          href="#try-pantopus"
          className={styles.chooseAnotherLink}
          onClick={(e) => {
            e.preventDefault();
            const el = document.getElementById('try-pantopus');
            const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
            el?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'center' });
          }}
        >
          ↑ Choose another starting point
        </a>
      </div>
    </section>
  );
}
