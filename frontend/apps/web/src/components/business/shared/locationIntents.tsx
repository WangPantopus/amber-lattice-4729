import type { ReactNode } from 'react';
import { Building2, Factory, Home, Mailbox, Store, Truck } from 'lucide-react';
import type { LocationIntent } from '@pantopus/types';

/** What a place is for, in the owner's words: where an address is checked, and where a location is edited. */
export const INTENT_OPTIONS: { value: LocationIntent; label: string; icon: ReactNode }[] = [
  { value: 'CUSTOMER_FACING', label: 'Customers visit this location', icon: <Store className="w-5 h-5" /> },
  { value: 'OFFICE_NOT_PUBLIC', label: 'Office / not open to public', icon: <Building2 className="w-5 h-5" /> },
  { value: 'WAREHOUSE', label: 'Warehouse / storage', icon: <Factory className="w-5 h-5" /> },
  { value: 'HOME_BASED_PRIVATE', label: 'I work from home', icon: <Home className="w-5 h-5" /> },
  { value: 'SERVICE_AREA_ONLY', label: 'I travel to customers', icon: <Truck className="w-5 h-5" /> },
  { value: 'MAILING_ONLY', label: 'Mailing address only', icon: <Mailbox className="w-5 h-5" /> },
];

/** The kind a place was saved or checked as, and the use it stands for. */
export const TYPE_INTENT: Record<string, LocationIntent> = {
  storefront: 'CUSTOMER_FACING', office: 'OFFICE_NOT_PUBLIC', warehouse: 'WAREHOUSE',
  home_based_private: 'HOME_BASED_PRIVATE', service_area_only: 'SERVICE_AREA_ONLY', mailing_only: 'MAILING_ONLY',
};

/** "I work from home" for a use; null for one without words. */
export const intentLabel = (intent: string | null | undefined) => INTENT_OPTIONS.find((option) => option.value === intent)?.label ?? null;

/** The same for a kind of place ("home_based_private"). */
export const typeLabel = (type: string | null | undefined) => intentLabel(TYPE_INTENT[type || '']);
