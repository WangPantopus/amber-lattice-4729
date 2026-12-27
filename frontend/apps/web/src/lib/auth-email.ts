// The email somebody typed on one sign-in page, for the next one they open: "This email already has an account" leads to
// Sign in and Forgot password with it filled in. Kept in this tab only and never in the address, and read once.
const KEY = 'pantopus:auth-email';

export function carryAuthEmail(email: string): void {
  try { if (email.trim()) sessionStorage.setItem(KEY, email.trim()); } catch { /* Private mode: they type it again. */ }
}

export function takeAuthEmail(): string {
  try {
    const email = sessionStorage.getItem(KEY) || '';
    sessionStorage.removeItem(KEY);
    return email;
  } catch { return ''; }
}
