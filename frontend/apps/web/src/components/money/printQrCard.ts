// A card to print with a QR code already drawn on the page (the counter's, a Crew Day link's).

/**
 * Opens the card and the print dialog. `codeId` is the element that holds the code. The words come from people, so they
 * are set as text and never written as markup.
 */
export function printQrCard({ codeId, title, above = [], below = [] }: { codeId: string; title: string; above?: string[]; below?: string[] }): void {
  const code = document.getElementById(codeId)?.innerHTML || '';
  const card = window.open('', '_blank', 'width=480,height=640');
  if (!card) return;
  card.document.write(`<!doctype html><title>Pay</title><body style="font-family:system-ui;text-align:center;padding:40px">
    <h1 style="font-size:28px;margin:0 0 8px"></h1><div id="above" style="margin-bottom:24px"></div>${code}<div id="below" style="margin-top:24px"></div></body>`);
  card.document.close();
  card.document.title = title;
  const heading = card.document.querySelector('h1');
  if (heading) heading.textContent = title;
  for (const [id, lines] of [['above', above], ['below', below]] as const) {
    for (const line of lines) {
      const text = card.document.createElement('p');
      text.style.cssText = 'color:#555;margin:0 0 4px';
      text.textContent = line;
      card.document.getElementById(id)?.append(text);
    }
  }
  card.focus();
  card.print();
}
