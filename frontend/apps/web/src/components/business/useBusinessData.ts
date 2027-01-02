import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from '@/components/ui/toast-store';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import { isRefusal } from '@/lib/optionalRead';
import type {
  BusinessUser,
  BusinessProfile,
  BusinessLocation,
  OnboardingStatus,
  FoundingOfferStatus,
  BusinessDashboardResponse,
} from '@pantopus/api';
import type { CommerceSettings } from '@pantopus/api/endpoints/storefrontOrders';
import type { PosConnectionSummary } from '@pantopus/api/endpoints/posSync';

interface BusinessAccess {
  hasAccess: boolean;
  isOwner: boolean;
  role_base: string | null;
  permissions: string[];
}

// Shared by the dashboard and sidebar; QueryProvider retires this cache on session changes.
export function businessAccessQuery(businessId: string) {
  return {
    queryKey: ['businesses', 'access', businessId] as const,
    queryFn: () => api.businessIam.getMyBusinessAccess(businessId),
    staleTime: 0,
    refetchOnWindowFocus: true,
  };
}

export interface UseBusinessDataReturn {
  business: BusinessUser | null;
  profile: BusinessProfile | null;
  locations: BusinessLocation[];
  team: Record<string, any>[];
  catalog: Record<string, any>[];
  /** How many items there are: `catalog` is the first 50. */
  catalogTotal: number | undefined;
  pages: Record<string, any>[];
  access: BusinessAccess;
  onboarding: OnboardingStatus | null;
  foundingOffer: FoundingOfferStatus | null;
  /** Switches the server decided for this business (Wave F); null until read or from an older server. */
  features: BusinessDashboardResponse['features'] | null;
  /** How it takes orders (Wave D), and how many wait for an answer; null from an older server. */
  commerceSettings: CommerceSettings | null;
  pendingOrders: number | null;
  pickupWaiting: BusinessDashboardResponse['pickup_waiting'];
  tableRequests: BusinessDashboardResponse['table_requests'];
  crewDayRequests: BusinessDashboardResponse['crew_day_requests'];
  refundAsks: BusinessDashboardResponse['refund_asks'];
  returnAsks: BusinessDashboardResponse['return_asks'];
  /** The registers it is kept in step with (catalog.edit); null from a server that connects none. */
  posConnections: PosConnectionSummary[] | null;
  loading: boolean;
  error: string;
  refresh: () => Promise<void>;
}

const NO_ACCESS: BusinessAccess = { hasAccess: false, isOwner: false, role_base: null, permissions: [] };

export function useBusinessData(businessId: string): UseBusinessDataReturn {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [business, setBusiness] = useState<BusinessUser | null>(null);
  const [profile, setProfile] = useState<BusinessProfile | null>(null);
  const [locations, setLocations] = useState<BusinessLocation[]>([]);
  const [team, setTeam] = useState<Record<string, any>[]>([]);
  const [catalog, setCatalog] = useState<Record<string, any>[]>([]);
  const [catalogTotal, setCatalogTotal] = useState<number | undefined>(undefined);
  const [pages, setPages] = useState<Record<string, any>[]>([]);
  const [access, setAccess] = useState<BusinessAccess>(NO_ACCESS);
  const [onboarding, setOnboarding] = useState<OnboardingStatus | null>(null);
  const [foundingOffer, setFoundingOffer] = useState<FoundingOfferStatus | null>(null);
  const [features, setFeatures] = useState<BusinessDashboardResponse['features'] | null>(null);
  const [commerceSettings, setCommerceSettings] = useState<CommerceSettings | null>(null);
  const [pendingOrders, setPendingOrders] = useState<number | null>(null);
  const [pickupWaiting, setPickupWaiting] = useState<BusinessDashboardResponse['pickup_waiting']>(null);
  const [tableRequests, setTableRequests] = useState<BusinessDashboardResponse['table_requests']>(null);
  const [crewDayRequests, setCrewDayRequests] = useState<BusinessDashboardResponse['crew_day_requests']>(null);
  const [refundAsks, setRefundAsks] = useState<BusinessDashboardResponse['refund_asks']>(null);
  const [returnAsks, setReturnAsks] = useState<BusinessDashboardResponse['return_asks']>(null);
  const [posConnections, setPosConnections] = useState<PosConnectionSummary[] | null>(null);
  const reads = useRef({ generation: 0 }).current;
  // The menu around the page asks for this person's access again when they come back to the tab. The page follows that
  // answer, without a read of its own: somebody taken off the team keeps nothing of the business in front of them.
  const seat = useQuery({ ...businessAccessQuery(businessId), enabled: false });
  const refused = seat.isError && isRefusal(seat.error);
  // The business already on screen. Reading it again after a change stays in the background: the page used to give way to
  // "Loading business…" each time, and whoever was working down a long list lost their search and their place.
  const shown = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    const generation = ++reads.generation;
    const marker = api.authSessionMarker();
    const current = () => generation === reads.generation && marker === api.authSessionMarker();
    const quiet = shown.current === businessId;
    if (!quiet) {
      setLoading(true);
      setFoundingOffer(null);
      setPickupWaiting(null);
    }
    setError('');
    try {
      const token = getAuthToken();
      if (!token) { router.push('/login'); return; }

      const [res, currentAccess] = await Promise.all([
        api.businesses.getBusinessDashboard(businessId) as Promise<BusinessDashboardResponse>,
        queryClient.fetchQuery(businessAccessQuery(businessId)),
      ]);
      if (!current()) return;
      shown.current = businessId;
      setBusiness(res.business);
      setProfile(res.profile);
      setLocations(res.locations || []);
      setTeam(res.team || []);
      setCatalog(res.catalog || []);
      setCatalogTotal((res as { catalog_total?: number }).catalog_total);
      setPages(res.pages || []);
      setAccess(currentAccess);
      setOnboarding(res.onboarding || null);
      setFeatures(res.features || null);
      setCommerceSettings(res.commerce_settings || null);
      setPendingOrders(res.pending_orders_count ?? null);
      setPickupWaiting(res.pickup_waiting ?? null);
      setTableRequests(res.table_requests ?? null);
      setCrewDayRequests(res.crew_day_requests ?? null);
      setRefundAsks(res.refund_asks ?? null);
      setReturnAsks(res.return_asks ?? null);
      setPosConnections(res.pos_connections_summary || null);
      // This owner-only banner must not hold up the dashboard or any of its tabs.
      // A reply from before another refresh, business or account cannot restore it.
      if (currentAccess.isOwner) {
        void api.businesses.getFoundingOfferStatus().then((offer) => {
          if (current()) setFoundingOffer(offer);
        }).catch(() => { /* The dashboard remains available without the offer. */ });
      }
    } catch (e: unknown) {
      if (!current()) return;
      setPickupWaiting(null);
      const msg = e instanceof Error ? e.message : 'Failed to load dashboard';
      const status = (e as { statusCode?: number } | null)?.statusCode;
      // What is on screen stays when only the reading again failed; someone who lost access sees that at once.
      if (quiet && ![401, 403, 404].includes(status ?? 0)) {
        toast.error('Your change is saved, but this page couldn’t be refreshed. Reload it to see the latest.');
        return;
      }
      shown.current = null;
      setError(msg);
    } finally {
      if (current()) setLoading(false);
    }
  }, [businessId, queryClient, router, reads]);

  useEffect(() => {
    void refresh();
    return () => { reads.generation++; };
  }, [refresh, reads]);

  return {
    business,
    profile,
    locations,
    team,
    catalog,
    catalogTotal,
    pages,
    access: refused ? NO_ACCESS : access.hasAccess && seat.data ? seat.data : access,
    onboarding,
    foundingOffer,
    features,
    commerceSettings,
    pendingOrders,
    pickupWaiting,
    tableRequests,
    crewDayRequests,
    refundAsks,
    returnAsks,
    posConnections,
    loading,
    error: error || (refused ? seat.error?.message || 'No access to this business' : ''),
    refresh,
  };
}
