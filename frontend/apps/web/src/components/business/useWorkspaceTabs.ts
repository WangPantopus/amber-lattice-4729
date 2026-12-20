'use client';

import { useQuery } from '@tanstack/react-query';
import { businessAccessQuery } from '@/components/business/useBusinessData';
import { moneyHubOn, useMoneyHub } from '@/components/business/money/useMoneyHub';
import { useInsightsV2 } from '@/components/business/insights/useBusinessInsights';
import { loyaltyThere, useLoyaltySetup } from '@/components/loyalty/useLoyaltySetup';
import { useFeatureFlag } from '@/hooks/useFeatureFlag';
import { businessSectionsFor, businessTabsFor, type BusinessTab, type VisibleSection } from './workspaceTabs';

/**
 * The business's tabs as the app's sidebar and the phone's Business bar read them: the person's access and the switches
 * the tabs wait for, through the same shared reads the dashboard makes (workspaceTabs is the one list of rules).
 * `registers` is known only on the dashboard (its answer carries the register summary), so here Catalog & Hours stands
 * on its other sub-tabs, which every member has.
 */
export function useWorkspaceTabs(businessId: string): {
  access: { hasAccess: boolean; isOwner: boolean; permissions: string[] } | undefined;
  can: (permission: string) => boolean;
  tabs: BusinessTab[];
  sections: VisibleSection[];
} {
  const { data: access } = useQuery(businessAccessQuery(businessId));
  const can = (permission: string) => access?.hasAccess === true && (access.isOwner || access.permissions.includes(permission));
  const member = access?.hasAccess === true;
  const businessFile = useFeatureFlag('business_file', { enabled: member });
  const insightsV2 = useInsightsV2(businessId, access);
  const moneyHub = useMoneyHub(businessId, member);
  const mailCampaigns = useFeatureFlag('business_mail_campaigns', { enabled: member });
  const loyaltySetup = useLoyaltySetup(businessId, member && (can('catalog.view') || can('orders.manage')));
  const tabs = businessTabsFor(access, {
    business_file: businessFile, business_money: moneyHubOn(moneyHub.data), business_insights_v2: insightsV2.on, business_mail_campaigns: mailCampaigns,
    loyalty: loyaltyThere(businessId, loyaltySetup),
  });
  return { access, can, tabs, sections: businessSectionsFor(tabs) };
}
