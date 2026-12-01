// Parses the weekly "Tech Help" pre-registration report exported from Club
// Express as CSV, and turns it into the record shape importPreRegistrations()
// expects: { name, device, problem, ceRegId, timestamp }
//
// The export has a title row, then a header row with columns like:
//   Assigned to Tech Team | Checked In Order | Time | Name (Last, First) |
//   Checked in at the Club | Tech Devices | Tech Issue
// Column order and exact wording can shift between exports, so headers are
// matched by keyword rather than fixed position.

function parseCsvLines(text) {
  // Minimal CSV parser that handles quoted fields containing commas.
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else { inQuotes = false; }
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(field); field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      rows.push(row); row = [];
    } else {
      field += c;
    }
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(cell => String(cell || '').trim() !== ''));
}

function reformatName(raw) {
  // "Last, First" -> "First Last". Leaves already-normal names untouched.
  const str = String(raw || '').trim();
  const commaIdx = str.indexOf(',');
  if (commaIdx === -1) return str;
  const last = str.slice(0, commaIdx).trim();
  const first = str.slice(commaIdx + 1).trim();
  return `${first} ${last}`.trim();
}

function parsePreRegistrationCsv(text) {
  const rows = parseCsvLines(text);
  const MAX_HEADER_SCAN_ROWS = 10;
  let headerRowIndex = -1;
  let nameIdx = -1, deviceIdx = -1, problemIdx = -1, timeIdx = -1, orderIdx = -1;

  for (let i = 0; i < Math.min(rows.length, MAX_HEADER_SCAN_ROWS); i++) {
    const candidate = rows[i].map(h => String(h || '').toLowerCase().trim());
    const nIdx = candidate.findIndex(h => h.includes('name'));
    const dIdx = candidate.findIndex(h => h.includes('device'));
    const pIdx = candidate.findIndex(h => h.includes('issue') || h.includes('problem'));
    if (nIdx > -1 && dIdx > -1 && pIdx > -1) {
      headerRowIndex = i;
      nameIdx = nIdx; deviceIdx = dIdx; problemIdx = pIdx;
      timeIdx = candidate.findIndex(h => h === 'time' || h.includes('time'));
      orderIdx = candidate.findIndex(h => h.includes('order'));
      break;
    }
  }

  if (headerRowIndex === -1) {
    return { error: 'Could not find a header row with Name, Tech Devices, and Tech Issue columns.' };
  }

  const records = [];
  for (let i = headerRowIndex + 1; i < rows.length; i++) {
    const row = rows[i];
    const name = reformatName(row[nameIdx]);
    const device = String(row[deviceIdx] || '').trim();
    const problem = String(row[problemIdx] || '').trim();
    if (!name || !device || !problem) continue;

    const time = timeIdx > -1 ? String(row[timeIdx] || '').trim() : '';
    const order = orderIdx > -1 ? String(row[orderIdx] || '').trim() : '';
    // Dedupe key: same person + same registered time is treated as the same
    // registration, so re-uploading the same weekly export is always safe.
    const ceRegId = `${name}|${time || order}`;

    records.push({ name, device, problem, ceRegId, timestamp: time || undefined });
  }

  return { records };
}

/**
 * Parses a Club Express member list export. Looks for First Name/Last Name
 * columns (or a single Name/Full Name column), scanning the first several
 * rows for the header since exports sometimes have a title row above it.
 */
function parseMembersCsv(text) {
  const rows = parseCsvLines(text);
  const MAX_HEADER_SCAN_ROWS = 10;
  let headerRowIndex = -1;
  let firstIdx = -1, lastIdx = -1, nameIdx = -1;

  for (let i = 0; i < Math.min(rows.length, MAX_HEADER_SCAN_ROWS); i++) {
    const candidate = rows[i].map(h => String(h || '').toLowerCase().trim());
    const fIdx = candidate.indexOf('first name');
    const lIdx = candidate.indexOf('last name');
    const nIdx = candidate.findIndex(h => h === 'name' || h === 'full name');
    if ((fIdx > -1 && lIdx > -1) || nIdx > -1) {
      headerRowIndex = i;
      firstIdx = fIdx; lastIdx = lIdx; nameIdx = nIdx;
      break;
    }
  }

  if (headerRowIndex === -1) {
    return { error: 'Could not find a header row with First Name/Last Name (or Name) columns.' };
  }

  const records = [];
  for (let i = headerRowIndex + 1; i < rows.length; i++) {
    const row = rows[i];
    if (firstIdx > -1 && lastIdx > -1) {
      const first = String(row[firstIdx] || '').trim();
      const last = String(row[lastIdx] || '').trim();
      if (!first && !last) continue;
      records.push({ first, last });
    } else if (nameIdx > -1) {
      const name = reformatName(row[nameIdx]);
      if (!name) continue;
      records.push({ name });
    }
  }

  return { records };
}

/**
 * Parses an expired-members export from Club Express. Expects a "Full Name"
 * (or "Name") column - or First Name/Last Name - and, if there's a "Status"
 * column, keeps only the rows whose status says expired. Full Name values are
 * already "First Last" and are kept as-is (reformatting would mangle names
 * like "John Q Public, Jr."). Returns { names: [...] }.
 */
function parseExpiredCsv(text) {
  const rows = parseCsvLines(text);
  const MAX_HEADER_SCAN_ROWS = 10;
  let headerRowIndex = -1;
  let firstIdx = -1, lastIdx = -1, nameIdx = -1, fullIdx = -1, statusIdx = -1;

  for (let i = 0; i < Math.min(rows.length, MAX_HEADER_SCAN_ROWS); i++) {
    const candidate = rows[i].map(h => String(h || '').toLowerCase().trim());
    const fIdx = candidate.indexOf('first name');
    const lIdx = candidate.indexOf('last name');
    const fullI = candidate.indexOf('full name');
    const nIdx = candidate.indexOf('name');
    if ((fIdx > -1 && lIdx > -1) || fullI > -1 || nIdx > -1) {
      headerRowIndex = i;
      firstIdx = fIdx; lastIdx = lIdx; fullIdx = fullI; nameIdx = nIdx;
      statusIdx = candidate.indexOf('status');
      break;
    }
  }

  if (headerRowIndex === -1) {
    return { error: 'Could not find a header row with a Full Name (or First Name/Last Name) column.' };
  }

  const names = [];
  for (let i = headerRowIndex + 1; i < rows.length; i++) {
    const row = rows[i];
    if (statusIdx > -1 && !/expired/i.test(String(row[statusIdx] || ''))) continue;
    let name = '';
    if (fullIdx > -1) name = String(row[fullIdx] || '').trim();
    else if (firstIdx > -1 && lastIdx > -1) {
      name = `${String(row[firstIdx] || '').trim()} ${String(row[lastIdx] || '').trim()}`.trim();
    } else if (nameIdx > -1) name = reformatName(row[nameIdx]);
    if (name && !/^name removed$/i.test(name)) names.push(name);
  }

  return { names };
}

module.exports = { parsePreRegistrationCsv, parseMembersCsv, parseExpiredCsv, reformatName };
