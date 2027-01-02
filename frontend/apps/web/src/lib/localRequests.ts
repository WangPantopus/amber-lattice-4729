import { useFeatureFlag } from '@/hooks/useFeatureFlag';

/** Local requests: new public tasks shown to a business that asked for such work. Off until the server says otherwise. */
export const useLocalRequestsOn = (enabled = true) => useFeatureFlag('business_task_leads', { enabled }) && enabled;

export const localRequestsPath = (businessId: string) => `/app/businesses/${encodeURIComponent(businessId)}/local-requests`;

export const localRequestKeys = {
  settings: (businessId: string) => ['local-requests', businessId, 'settings'] as const,
  open: (businessId: string) => ['local-requests', businessId, 'open'] as const,
};
