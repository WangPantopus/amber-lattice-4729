export function claimInProgress(status: string) {
  return status === 'under_review';
}
