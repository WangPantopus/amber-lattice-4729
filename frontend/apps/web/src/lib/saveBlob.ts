/** Saves a file the page already has (a receipt's PDF) under `name`, as a download link would. */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Safari reads the address after the click.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
