@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.mailbox.cards.sheet

import org.json.JSONObject

/**
 * What a card's page is told by the app that shows it ([CardPageScreen]); the iPhone's is `CardPageScript` in
 * `CardPageModel.swift`. The keys are the website's own (`components/mailbox/cards/guestCards.ts`).
 */
internal object CardPageScript {
    /** The name the page knows the app by ([CardPageBridge]). */
    const val BRIDGE = "PantopusCards"

    /**
     * Opens first, on the website's own address and in no history, and goes on to [url]. It hands over what goes along (in
     * the tab's storage, never in the address). The page keeps the links of the cards made here, the keys that take them back
     * and a card half written, and nothing else holds them. They are this account's alone: signing out empties the web view's
     * storage (`HolidayCardsRepository.forgetCardPages`), and should another account's still be here, they go now. [from]
     * fills "From" until a card made here was signed with another name.
     */
    fun door(
        url: String,
        account: String,
        going: CardGoing,
        from: String = "",
    ): String {
        val along = JSONObject()
        going.to?.let { along.put("pantopus:card-next-to", it) }
        if (going.words.isNotEmpty()) along.put("pantopus:card-next-words", going.words)
        if (going.quiet) along.put("pantopus:card-next-quiet", "1")
        val told = JSONObject().put("url", url).put("account", account).put("along", along).put("from", from)
        // Inside a script element: no "</script>" in what someone typed may end it.
        val safe = told.toString().replace("<", "\\u003c")
        return """
            <!doctype html><meta name="viewport" content="width=device-width"><script>
            (() => {
              const { url, account, along, from } = $safe;
              try {
                if (localStorage.getItem('pantopus:app-account') !== account) {
                  localStorage.clear();
                  localStorage.setItem('pantopus:app-account', account);
                }
                if (from && !localStorage.getItem('pantopus:card-from-name')) localStorage.setItem('pantopus:card-from-name', from);
                sessionStorage.clear();
                sessionStorage.setItem('pantopus:app', 'android');
                for (const [key, value] of Object.entries(along)) sessionStorage.setItem(key, value);
              } catch { /* storage off */ }
              location.replace(url);
            })();
            </script>
            """.trimIndent()
    }

    /** Tells the page an app was picked in the share sheet it opened. */
    const val HANDED_ON = "window.__handedOn?.()"

    /**
     * Runs on each page as it begins, and again once it's there, in case it began first. It says the app shows it (the page
     * then puts away its own ways out to the website, the store and the prices), tells how many cards were made here, brings
     * links that leave the cards to the app, and gives the page what this phone's web view lacks: sharing, printing, saving.
     */
    val PAGE =
        """
        (() => {
          if (window.__inApp || !document.documentElement) return;
          window.__inApp = true;
          document.documentElement.dataset.app = 'android';
          const app = window.$BRIDGE;
          if (!app) return;
          const lasts = (card) => Math.max(card.at, Date.parse(card.opensAt || '') || 0) + 90 * 864e5 > Date.now();
          const count = () => {
            try { app.made(JSON.parse(localStorage.getItem('pantopus:cards-made-here') || '[]').filter(lasts).length); } catch { /* storage off */ }
          };
          window.addEventListener('pantopus:cards-made-here-changed', count);
          count();
          // Shared once an app was picked for it; back here without one, it wasn't.
          let picked = null;
          window.__handedOn = () => picked?.();
          navigator.share = ({ text, url }) => new Promise((shared, not) => {
            const back = () => setTimeout(() => not(new DOMException('Closed', 'AbortError')), 1000);
            picked = () => { window.removeEventListener('focus', back); shared(); };
            window.addEventListener('focus', back, { once: true });
            app.share([text, url].filter(Boolean).join(' '));
          });
          window.print = () => app.print();
          // The keyboard comes up in steps, and the page gets shorter with each. Once it stands still, the box being typed in is
          // brought clear of it and of the button over it.
          let still;
          window.addEventListener('resize', () => {
            clearTimeout(still);
            still = setTimeout(() => {
              const box = document.activeElement;
              const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
              if (box?.matches('input, textarea')) {
                box.scrollIntoView({ block: box.matches('input') ? 'center' : 'nearest', behavior: calm ? 'instant' : 'smooth' });
              }
            }, 120);
          });
          document.addEventListener('click', (event) => {
            const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
            if (!link) return;
            const to = new URL(link.href);
            const file = link.getAttribute('download');
            if (file === null && to.origin === location.origin && to.pathname.startsWith('/cards/') && !link.target) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            if (file === null) { app.leave(to.href); return; }
            fetch(link.href).then((answer) => answer.blob()).then((blob) => {
              const reader = new FileReader();
              reader.onload = () => app.save(file || 'card', blob.type, String(reader.result).split(',')[1] || '');
              reader.readAsDataURL(blob);
            });
          }, true);
        })();
        """.trimIndent()
}
