// Posting, bidding on and taking tasks are for people 18 and older. When the server has no answer yet it refuses with
// ADULT_CONFIRM_NEEDED; this asks once ("Are you 18 or older?"), saves the answer (the same one money between people,
// Pulse and Moments use) and sends the request again. Anything else, or "Not now", is thrown to the caller as before.

import * as api from '@pantopus/api';
import { confirmStore } from '@/components/ui/confirm-store';

export async function askingAdult<T>(send: () => Promise<T>): Promise<T> {
  try {
    return await send();
  } catch (err) {
    const { code, message } = (err ?? {}) as { code?: string; message?: string };
    if (code !== 'ADULT_CONFIRM_NEEDED') throw err;
    const confirmed = await confirmStore.open({
      title: 'Are you 18 or older?',
      description: message,
      confirmLabel: "I'm 18 or older",
      cancelLabel: 'Not now',
      variant: 'primary',
    });
    if (!confirmed) throw err;
    await api.money.confirmAdult();
    return send();
  }
}
