// Bulk-import licenses through the Keygate admin API.
//
//   KEYGATE_TOKEN=kg_live_... node scripts/migrate-import.mjs licenses.csv
//   KEYGATE_TOKEN=kg_live_... node scripts/migrate-import.mjs licenses.csv --apply
//
// CSV columns (header required): email, product_id, plan_id,
// valid_until (RFC 3339, optional), quantity (optional), notes (optional),
// external_customer_id (optional).
// Dry run is the default; --apply issues licenses and writes <csv>.results.csv
// with the newly generated keys. Keys are shown once by the API, so keep the
// results file private.

import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const apply = args.includes('--apply');
const outIdx = args.indexOf('--out');
const api = (process.env.KEYGATE_API || 'https://keygate.unionuser.com').replace(/\/$/, '');
const token = process.env.KEYGATE_TOKEN;

if (!file) {
  console.error('usage: KEYGATE_TOKEN=kg_live_... node scripts/migrate-import.mjs <csv> [--apply] [--out results.csv]');
  process.exit(2);
}
if (apply && !token) {
  console.error('KEYGATE_TOKEN is required with --apply');
  process.exit(2);
}

const outFile = outIdx >= 0 ? args[outIdx + 1] : file.replace(/\.csv$/i, '') + '.results.csv';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (char !== '\r') {
      field += char;
    }
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((entry) => entry.some((value) => value.trim() !== ''));
}

function csvEscape(value) {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

const rows = parseCsv(fs.readFileSync(file, 'utf8'));
if (!rows.length) {
  console.error('CSV is empty');
  process.exit(2);
}
const header = rows[0].map((name) => name.replace(/^﻿/, '').trim().toLowerCase());
const index = Object.fromEntries(header.map((name, i) => [name, i]));
for (const required of ['email', 'product_id', 'plan_id']) {
  if (!(required in index)) {
    console.error(`CSV is missing required column: ${required}`);
    process.exit(2);
  }
}

const get = (row, key) => (key in index ? String(row[index[key]] ?? '').trim() : '');
const results = [['email', 'license_key', 'license_id', 'status', 'error']];
let ok = 0;
let failed = 0;

for (let i = 1; i < rows.length; i += 1) {
  const row = rows[i];
  const email = get(row, 'email');
  const productId = get(row, 'product_id');
  const planId = get(row, 'plan_id');
  const validUntil = get(row, 'valid_until');
  const quantity = get(row, 'quantity');
  const notes = get(row, 'notes');
  const externalCustomerId = get(row, 'external_customer_id');
  const label = `row ${i + 1} (${email || 'no email'})`;

  if (!email || !productId || !planId) {
    results.push([email, '', '', 'skipped', 'email, product_id and plan_id are required']);
    failed += 1;
    console.log(`${label}: skipped, missing required field`);
    continue;
  }
  if (validUntil && Number.isNaN(Date.parse(validUntil))) {
    results.push([email, '', '', 'skipped', 'valid_until is not a valid date']);
    failed += 1;
    console.log(`${label}: skipped, invalid valid_until`);
    continue;
  }

  const payload = {
    email,
    product_id: productId,
    plan_id: planId,
    notes,
    external_customer_id: externalCustomerId,
  };
  if (validUntil) payload.valid_until = new Date(validUntil).toISOString();
  if (quantity) payload.quantity = Number(quantity);

  if (!apply) {
    results.push([email, '', '', 'dry-run', '']);
    ok += 1;
    console.log(`${label}: dry-run ok`);
    continue;
  }

  let lastError = '';
  let done = false;
  for (let attempt = 0; attempt < 3 && !done; attempt += 1) {
    if (attempt) await sleep(1000 * attempt);
    try {
      const res = await fetch(`${api}/api/v1/admin/licenses`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.success) {
        const license = body.data || {};
        results.push([email, license.license_key || '', license.id || '', 'created', '']);
        ok += 1;
        console.log(`${label}: created ${license.id}`);
        done = true;
        break;
      }
      lastError = body.error?.message || `HTTP ${res.status}`;
      if (res.status < 500 && res.status !== 429) break;
    } catch (error) {
      lastError = error.message;
    }
  }
  if (!done) {
    results.push([email, '', '', 'failed', lastError]);
    failed += 1;
    console.log(`${label}: failed, ${lastError}`);
  }
  await sleep(120);
}

fs.writeFileSync(outFile, results.map((row) => row.map(csvEscape).join(',')).join('\n') + '\n', 'utf8');
console.log(`\n${apply ? 'imported' : 'dry-run'}: ${ok} ok, ${failed} failed → ${path.resolve(outFile)}`);
if (failed) process.exit(1);
