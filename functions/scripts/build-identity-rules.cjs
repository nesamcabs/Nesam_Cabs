// node functions/scripts/build-identity-rules.cjs <out-file>
// Builds the STRICT identity rules from the current firestore.rules, without changing that file. They are a candidate:
// publishing them stops every app that still writes driver or vehicle records itself, so they go live only after the
// apps call functions/src/identityRegistration.ts and the claims of existing records have been filled in.
// Each change names the exact text it replaces; if firestore.rules has moved on, the build stops and says where.
const fs = require('node:fs');
const path = require('node:path');

function buildIdentityRules(source) {
  let rules = source.replace(/\r\n/g, '\n');
  // Phase 0 (SEC-13, 11 Dec 2026): firestore.rules now holds the strict identity rules itself, so there is nothing left to
  // build. The rules are only checked for the markers the identity tests depend on.
  if (rules.includes('match /identity_claims/{claim}')) {
    for (const marker of ["allow create: if false; // submitDriverRegistration", "allow create: if false; // registerVehicle", "allow create: if false; // createDriverInvite", 'function driverIdentityOk(id)', 'function vehicleIdentityOk(id)']) {
      if (!rules.includes(marker)) throw new Error(`identity rules: firestore.rules has the identity block but lacks "${marker}".`);
    }
    return rules;
  }
  const once = (label, find, put) => {
    const parts = rules.split(find);
    if (parts.length !== 2) throw new Error(`identity rules: "${label}" matched ${parts.length - 1} times in firestore.rules. Update this script.`);
    rules = parts[0] + put + parts[1];
  };
  const between = (label, start, end, put) => {
    const a = rules.indexOf(start);
    const b = a < 0 ? -1 : rules.indexOf(end, a + start.length);
    if (a < 0 || b < 0 || rules.indexOf(start, a + 1) >= 0) throw new Error(`identity rules: "${label}" was not found exactly once. Update this script.`);
    rules = rules.slice(0, a) + put + rules.slice(b);
  };

  once('helpers', '    // ── Drivers ─', `    // ── One licence, one Driver ID; one registration number, one Car ID ──
    // Records are created and numbers written only by the server (functions/src/identityRegistration.ts). These hold
    // for everyone in a browser or app, the Master account included.
    match /identity_claims/{claim} {
      allow read, write: if false;
      match /events/{event} { allow read, write: if false; }
    }
    match /identity_owners/{record} { allow read, write: if false; }
    function samePath(path) {
      return request.resource.data.get(path, null) == resource.data.get(path, null);
    }
    function becomes(key) {
      return request.resource.data.get(key, '') == 'Approved' && resource.data.get(key, '') != 'Approved';
    }
    // The record's number is the one it was claimed with.
    function claimProven(id, field, value) {
      return exists(docPath('identity_owners', id))
             && value is string
             // The server writes lower-case hex; toHexString() here gives upper case.
             && get(docPath('identity_owners', id)).data.get(field, '') == hashing.sha256(value).toHexString().lower()
             && get(docPath('identity_owners', id)).data.get('blocked', false) == false;
    }
    function driverNumbersKept() {
      return samePath('licenseNumber') && samePath(['licenseInfo', 'number'])
             && (samePath('license') || request.resource.data.get('license', '') == 'Submitted')
             && samePath('vehicleNumber') && samePath(['vehicleInfo', 'vehicleNumber']);
    }
    function driverApprovalProven(id) {
      return !(becomes('status') || becomes('docStatus') || becomes('approvalStatus'))
             || claimProven(id, 'licenceDigest', request.resource.data.get('licenseNumber', ''));
    }
    function vehicleApprovalProven(id) {
      return !(becomes('docStatus') || becomes('approvalStatus'))
             || claimProven(id, 'vehicleDigest', request.resource.data.get('vehicleNumber', ''));
    }

    // The comparisons are made only when a request touches those fields: a staff save has little room left under the
    // limit of 1,000 expressions for one request.
    function driverIdentityOk(id) {
      let touched = request.resource.data.diff(resource.data).affectedKeys();
      return (!touched.hasAny(['licenseNumber', 'licenseInfo', 'license', 'vehicleNumber', 'vehicleInfo']) || driverNumbersKept())
             && (!touched.hasAny(['status', 'docStatus', 'approvalStatus']) || driverApprovalProven(id));
    }
    function vehicleIdentityOk(id) {
      let touched = request.resource.data.diff(resource.data).affectedKeys();
      return !touched.hasAny(['vehicleNumber', 'number'])
             && (!touched.hasAny(['docStatus', 'approvalStatus']) || vehicleApprovalProven(id));
    }

    // ── Drivers ─`);

  once('driver create', "      allow create: if (can('people') && staffFlag('partnerRights', 'createDriver')) || (isOwner(id) && driverSelfCreateOk());\n",
    '      allow create: if false; // submitDriverRegistration / officeCreateDriver\n');
  // The Master has a statement of their own, first. It allows nothing the long statement would not, and keeps within
  // the rules' limit of 1,000 expressions for one request. The identity conditions are on both.
  once('driver update opens', "      allow update: if (can('people') && staffDriverOk())\n",
    "      allow update: if isSuperAdmin() && driverIdentityOk(id);\n"
    + "      allow update: if driverIdentityOk(id) && ((can('people') && staffDriverOk())\n");
  once('driver update closes', "                                        'fleetStatus', 'updatedAt']));\n      allow delete: if can('people') && (isSuperAdmin() || isLegacyStaff());\n",
    "                                        'fleetStatus', 'updatedAt'])));\n      allow delete: if can('people') && (isSuperAdmin() || isLegacyStaff());\n");

  // Ends before the driver_invite_private block (added after this script was written), which must be kept.
  between('driver invites', "      allow create: if (changesDrivers() || (can('people') && staffFlag('partnerRights', 'createDriver'))) || (\n", '    // Aadhaar / PAN a fleet added with an invitation.',
    `      allow create: if false; // createDriverInvite
      allow update: if samePath('licenseNumber') && samePath('phone')
                    && ((changesDrivers() || (can('people') && staffFlag('partnerRights', 'createDriver')))
                        || (isVendor() && resource.data.vendorId == uid()
                            && request.resource.data.get('vendorId', uid()) == uid()
                            && request.resource.data.get('preApproved', false) == false));
      allow delete: if false; // revokeDriverInvite
    }

`);

  between('vehicle create', "      allow create: if (can('fleet') && staffFlag('partnerRights', 'createVehicle')) || (\n", '      // A vendor may change operational fields freely',
    '      allow create: if false; // registerVehicle\n');
  once('vehicle update opens', "      allow update: if (can('fleet')\n                        && staffPartnerOk('Vehicles',",
    "      allow update: if isSuperAdmin() && vehicleIdentityOk(vehicleId);\n"
    + "      allow update: if vehicleIdentityOk(vehicleId) && ((can('fleet')\n                        && staffPartnerOk('Vehicles',");
  once('vehicle update closes', "                            || request.resource.data.docStatus == 'Pending'));\n      // Approved or driver-paired vehicles",
    "                            || request.resource.data.docStatus == 'Pending')));\n      // Approved or driver-paired vehicles");
  return rules;
}

module.exports = { buildIdentityRules };

if (require.main === module) {
  const out = process.argv[2];
  if (!out) { console.error('Usage: node build-identity-rules.cjs <out-file>'); process.exit(2); }
  const source = path.join(__dirname, '..', '..', 'firestore.rules');
  if (path.resolve(out) === path.resolve(source)) { console.error('Refusing to overwrite firestore.rules.'); process.exit(2); }
  fs.writeFileSync(out, buildIdentityRules(fs.readFileSync(source, 'utf8')));
  console.log(`strict identity rules written to ${out}`);
}
