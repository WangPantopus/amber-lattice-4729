import { toast } from '@/components/ui/toast-store';

/** Copies [text] and says [done]; a browser that won't (no permission, an insecure address) is said too. */
export async function copyWithWord(text: string, done: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(done);
  } catch {
    toast.error('Couldn’t copy it from here.');
  }
}
