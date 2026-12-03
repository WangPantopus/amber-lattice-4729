'use strict';

// A business made with its owner's own account email keeps that email as its public contact
// (BusinessProfile.public_email), and its account row gets an address of its own: User.email must be unique, and the
// owner's email already belongs to the owner. The internal address is never a sign-in and nothing is ever mailed to
// it; mail for the business goes to its public email or its owners.

const INTERNAL_EMAIL_DOMAIN = 'internal.pantopus.com';
const INTERNAL_EMAIL = /^biz\+[^@\s]+@internal\.pantopus\.com$/i;

/** The internal address for a business account id. */
function internalBusinessEmail(id) {
  return `biz+${id}@${INTERNAL_EMAIL_DOMAIN}`;
}

/** Is this one of those internal addresses (never to be mailed or shown)? */
function isInternalBusinessEmail(email) {
  return INTERNAL_EMAIL.test(String(email || '').trim());
}

/** The email to show or mail for a business: its account email unless that is internal, else its public email. */
function businessContactEmail(accountEmail, publicEmail) {
  if (accountEmail && !isInternalBusinessEmail(accountEmail)) return accountEmail;
  return publicEmail && !isInternalBusinessEmail(publicEmail) ? publicEmail : null;
}

module.exports = { INTERNAL_EMAIL_DOMAIN, internalBusinessEmail, isInternalBusinessEmail, businessContactEmail };
