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
