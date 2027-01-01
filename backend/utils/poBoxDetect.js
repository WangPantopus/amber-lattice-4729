'use strict';

// Pure CMRA / PO Box detection, shared by businessAddressService and publicRecords/normalize
// (so the standalone business-catalog build can reuse publicRecords/normalize without DB/env setup).

/** Known CMRA business name patterns (case-insensitive). */
const CMRA_BUSINESS_NAMES = [
  'ups store',
  'the ups store',
  'mailboxes etc',
  'pak mail',
  'postnet',
  'postal connections',
  'aim mail center',
  'ipostal1',
  'regus',
  'davinci',
];

/** Regex for CMRA / mailbox keywords in address line 1. */
const CMRA_KEYWORDS = /\b(pmb|mailbox|mail\s*box|cmra)\b/i;

/** Regex for PO Box patterns. */
const PO_BOX_PATTERN = /^p\.?\s*o\.?\s*box\s+\d|^box\s+\d/i;
const PO_BOX_ANYWHERE = /\bp\.?\s*o\.?\s*box\b/i;

function detectCMRA_POBox(input) {
  const addr = (input.address || '').toLowerCase();

  if (PO_BOX_PATTERN.test(addr) || PO_BOX_ANYWHERE.test(addr)) {
    return { is_cmra: false, is_po_box: true, status: 'po_box', reasons: ['PO_BOX'] };
  }

  if (CMRA_KEYWORDS.test(addr)) {
    return { is_cmra: true, is_po_box: false, status: 'cmra_detected', reasons: ['CMRA_FLAG'] };
  }

  for (const name of CMRA_BUSINESS_NAMES) {
    if (addr.includes(name)) {
      return { is_cmra: true, is_po_box: false, status: 'cmra_detected', reasons: ['CMRA_FLAG'] };
    }
  }

  return { is_cmra: false, is_po_box: false, status: 'ok', reasons: [] };
}

module.exports = {
  CMRA_BUSINESS_NAMES,
  CMRA_KEYWORDS,
  PO_BOX_PATTERN,
  PO_BOX_ANYWHERE,
  detectCMRA_POBox,
};
