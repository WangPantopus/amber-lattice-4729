// ============================================================
// HOME ROLES NOTICE JOB
// Since 20261229400000_household_roles an admin, a manager and a member
// may open more of a home. Whoever owns a home where somebody already had
// such a role is told once what that means, with a way to Members, where
// a role can be changed; and that somebody was invited as "Tenant /
// Roommate", where nobody has said yet which it is.
// One notice for each owner and home (its idempotency key), however often
// this runs. It looks at the first DAYS days after the roles arrived, so
// a failed run is made up for, and does nothing afterwards.
// Runs daily at 18:20 UTC, in the daytime from Hawaii to New York.
// ============================================================

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const notifications = require('../services/notificationService');

const DAYS = 7;
const ROLES = ['admin', 'manager', 'member'];
const PAGE = 1000;
// The keys go in the request line, so a read takes this many homes.
const HOMES_PER_READ = 50;

// What each role gained, in the order of how much it is.
const GAINED = {
  admin: 'An admin can now open nearly everything, also the door codes, the Wi-Fi and every document.',
  manager: 'A manager can now open the repairs and the documents marked “Members” and “Managers”.',
  member: 'Members can now see who lives there, the documents marked “Members” and the emergency information.',
};

const must = ({ data, error }) => { if (error) throw error; return data || []; };

/** When the roles got these rights in this database; null before that. */
async function rolesSince() {
  const rows = must(await supabaseAdmin.from('HomeRolePermission').select('created_at')
    .eq('role_base', 'member').eq('permission', 'docs.view').eq('allowed', true).limit(1));
  return rows[0]?.created_at || null;
}

/** Home id → the people who had such a role there when the rights came: user id → role. */
async function peopleBefore(since) {
  const homes = new Map();
  for (let after = null; ;) {
    let query = supabaseAdmin.from('HomeOccupancy').select('id, home_id, user_id, role_base').in('role_base', ROLES)
      .eq('is_active', true).eq('verification_status', 'verified').lt('created_at', since).order('id').limit(PAGE);
    if (after) query = query.gt('id', after);
    const page = must(await query);
    for (const row of page) homes.set(row.home_id, (homes.get(row.home_id) || new Map()).set(row.user_id, row.role_base));
    if (page.length < PAGE) return homes;
    after = page.at(-1).id;
  }
}

function words(home, roles, asked) {
  const told = ROLES.filter((role) => roles.has(role)).map((role) => GAINED[role]);
  const question = asked ? ` ${asked === 1 ? 'Somebody was' : `${asked} people were`} invited as tenant or roommate: say there which it is.` : '';
  return `At ${home.name || home.address || 'your home'}: ${told.join(' ')} You can change a role on Members.${question}`;
}

async function homeRolesNotice() {
  const since = await rolesSince();
  if (!since || Date.now() - Date.parse(since) > DAYS * 24 * 60 * 60 * 1000) return { sent: 0 };
  const people = await peopleBefore(since);
  const ids = [...people.keys()];
  let sent = 0;
  for (let i = 0; i < ids.length; i += HOMES_PER_READ) {
    const batch = ids.slice(i, i + HOMES_PER_READ);
    const [homes, owners, open] = await Promise.all([
      supabaseAdmin.from('Home').select('id, name, address, home_status').in('id', batch).then(must),
      supabaseAdmin.from('HomeOwner').select('home_id, subject_id').in('home_id', batch).eq('subject_type', 'user').eq('owner_status', 'verified').then(must),
      // Whose documents wait for "Tenant" or "Roommate": only these homes are asked about below.
      supabaseAdmin.from('HomePermissionOverride').select('home_id').in('home_id', batch).eq('permission', 'docs.view').eq('allowed', false).is('created_by', null).then(must),
    ]);
    const keyOf = (owner) => `home-roles-2026-12:${owner.home_id}:${owner.subject_id}`;
    const told = new Set(owners.length === 0 ? [] : must(await supabaseAdmin.from('Notification').select('idempotency_key')
      .in('idempotency_key', owners.map(keyOf))).map((row) => row.idempotency_key));
    for (const owner of owners.filter((row) => !told.has(keyOf(row)))) {
      const home = homes.find((row) => row.id === owner.home_id);
      const ownersHere = new Set(owners.filter((row) => row.home_id === owner.home_id).map((row) => row.subject_id));
      const roles = new Set([...people.get(owner.home_id)].filter(([user]) => !ownersHere.has(user)).map(([, role]) => role));
      if (!home || ['archived', 'merged'].includes(home.home_status) || roles.size === 0) continue;
      const asked = open.some((row) => row.home_id === home.id)
        ? must(await supabaseAdmin.rpc('home_tenants_or_roommates', { p_home_id: home.id })).length : 0;
      const notice = await notifications.createNotification({
        userId: owner.subject_id, type: 'home_roles_changed', title: 'What your household can open now',
        body: words(home, roles, asked), icon: '🔑', link: `/app/homes/${home.id}/dashboard?tab=members`,
        metadata: { home_id: home.id }, idempotencyKey: keyOf(owner),
      });
      if (notice) sent += 1;
    }
  }
  if (sent) logger.info('[HomeRolesNotice] Owners told what the roles in their home may open', { sent });
  return { sent };
}

module.exports = homeRolesNotice;
