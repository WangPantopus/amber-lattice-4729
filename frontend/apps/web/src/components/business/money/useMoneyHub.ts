'use client';

import { useQuery } from '@tanstack/react-query';
import { businessMoney } from '@pantopus/api';

/**
 * The business's Money switches and the signed-in member's money permissions (GET /api/businesses/:id/money). The
 * switches are read for the business, so the web can't read them through the person's own flag route. While every
 * switch is off the workspace shows today's Invoices and Payments tabs unchanged.
 */
export function useMoneyHub(businessId: string, enabled = true) {
  return useQuery({
    queryKey: ['business-money-hub', businessId],
    queryFn: () => businessMoney.getMoneyHub(businessId),
    enabled: enabled && Boolean(businessId),
    staleTime: 60_000,
    retry: false,
  });
}

/** True when any Wave A switch is on for the business and the member may see its money. */
export function moneyHubOn(hub: businessMoney.MoneyHub | null | undefined): boolean {
  if (!hub?.can_view) return false;
  const s = hub.switches;
  return s.pay_links || s.invoice_tips || s.invoice_refunds || s.statement;
}
