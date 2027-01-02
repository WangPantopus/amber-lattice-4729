'use client';

import { secondaryButton } from '../parts';

/** What a page says once `useCrewAccess` closed it: nothing opens there again until it is loaded anew. */
export const CLOSED = 'You no longer have access to this page. Load it again to check.';
/** The server's own sentence first, where there is one, then the way on. */
export const closedText = (said: string) => (!said || said === CLOSED ? CLOSED : `${/[.!?]$/.test(said) ? said : `${said}.`} ${CLOSED}`);
/** The way on for somebody whose access came back. */
export const ReloadButton = ({ className = '' }: { className?: string }) => <button type="button" className={`${secondaryButton} ${className}`} onClick={() => window.location.reload()}>Reload</button>;
