'use client';

// ============================================================
// Compact client chip inside ProofStrip that listens for deliberately chosen areas in HeroLookup
// and offers a slim "Explore [area] ↑" return link without making ProofStrip itself a client component.
// ============================================================

import { useEffect, useState } from 'react';
import { loadSavedCoarseArea } from './heroArea';
import { HOME_AREA_EVENT, selectHeroDoor } from './homeHeroSelect';
import styles from './homeShell.module.css';

export default function ProofAreaReturn() {
  const [area, setArea] = useState<string | null>(null);

  useEffect(() => {
    const saved = loadSavedCoarseArea();
    if (saved?.areaLabel) setArea(saved.areaLabel);
    const onArea = (e: Event) => setArea((e as CustomEvent<string | null>).detail ?? null);
    window.addEventListener(HOME_AREA_EVENT, onArea);
    return () => window.removeEventListener(HOME_AREA_EVENT, onArea);
  }, []);

  if (!area) return null;

  return (
    <button
      type="button"
      className={styles.proofAreaBtn}
      onClick={() => selectHeroDoor({ door: 'explore', scroll: true, focusInput: false })}
    >
      Explore {area} ↑
    </button>
  );
}
