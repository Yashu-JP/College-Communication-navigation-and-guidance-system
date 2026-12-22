/*
 * Creates or updates the master faculty/admin staff account in Supabase.
 *
 * Credentials are read from server-only configuration (never committed):
 *   PORTAL_ADMIN_EMAIL, PORTAL_ADMIN_PASSWORD,
 *   PORTAL_ADMIN_USERNAME, PORTAL_ADMIN_DISPLAY_NAME,
 *   PORTAL_ADMIN_DESIGNATION, PORTAL_ADMIN_DEPARTMENT
 *
 * You can also pass --email and --password on the command line:
 *   npm run seed:staff -- --email admin@dbit.edu.in --password "YourStrongPass1"
 */
require('dotenv').config();
const { createSupabaseAdminClient } = require('../src/lib/supabase');
const { upsertPortalStaffAccount } = require('../src/lib/portal');

function argValue(name) {
  const args = process.argv.slice(2);
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 ? args[idx + 1] : undefined;
}

async function main() {
  const admin = createSupabaseAdminClient();
  if (!admin) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_SECRET_KEY in environment.');
  }

  const result = await upsertPortalStaffAccount(admin, {
    email: argValue('email') || process.env.PORTAL_ADMIN_EMAIL || '',
    password: argValue('password') || process.env.PORTAL_ADMIN_PASSWORD || '',
    username: argValue('username') || process.env.PORTAL_ADMIN_USERNAME,
    displayName: argValue('display-name') || process.env.PORTAL_ADMIN_DISPLAY_NAME,
    designation: argValue('designation') || process.env.PORTAL_ADMIN_DESIGNATION,
    department: argValue('department') || process.env.PORTAL_ADMIN_DEPARTMENT,
  });

  if (!result.ok) {
    throw new Error(result.error || result.reason || 'Could not create the staff account.');
  }

  const account = result.account;
  console.log(
    `Staff account ${result.action}: ${account.username} <${account.email}> (role=${account.role}, status=${account.status})`
  );
}

main().catch((err) => {
  console.error(`seed:staff failed: ${err.message || err}`);
  process.exitCode = 1;
});
