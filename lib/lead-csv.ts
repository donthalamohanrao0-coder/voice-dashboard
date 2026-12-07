const columns = ["name","phone","email","company","source","external_id","stage","consent","consent_evidence"];
const stages = ["New","Attempted","Contacted","Qualified","Appointment requested","Booked","Won","Lost"];

function cells(csv: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let closed = false;
  for (let index = 0; index < csv.length; index++) {
    const char = csv[index];
    if (quoted) {
      if (char !== '"') field += char;
      else if (csv[index + 1] === '"') { field += char; index++; }
      else { quoted = false; closed = true; }
    } else if (char === "," || char === "\n" || char === "\r") {
      row.push(field); field = ""; closed = false;
      if (char !== ",") {
        rows.push(row); row = [];
        if (char === "\r" && csv[index + 1] === "\n") index++;
      }
    } else if (char === '"' && !field && !closed) quoted = true;
    else if (char === '"' || closed) throw new Error("Malformed CSV quoting.");
    else field += char;
  }
  if (quoted) throw new Error("A quoted field is missing its closing quote.");
  if (row.length || field || closed) rows.push([...row,field]);
  return rows;
}

export function parseLeads(csv: string) {
  const [first, ...lines] = cells(csv.replace(/^\uFEFF/,""));
  const headers = first?.map(value => value.trim().toLowerCase()) || [];
  if (!headers.includes("name") || headers.some(key => !columns.includes(key)) || new Set(headers).size !== headers.length) {
    throw new Error("Use unique headers from name, phone, email, company, source, external_id, stage, consent and consent_evidence. Name is required.");
  }
  if (lines.length > 500) throw new Error("Import up to 500 rows at a time.");
  const rows = [];
  const errors = [];
  const seen = new Set<string>();
  for (const [index, line] of lines.entries()) {
    if (line.every(entry => !entry.trim())) continue;
    const input = Object.fromEntries(headers.map((header, position) => [header, line[position]?.trim() || ""]));
    const phone = input.phone?.replace(/[ ()-]/g,"") || null;
    const source = input.source || "CSV import";
    const external_id = input.external_id || null;
    const consent = input.consent || "unknown";
    const stage = input.stage || "New";
    const identity = external_id ? JSON.stringify([source,external_id]) : null;
    let error = "";
    if (line.length !== headers.length) error = "Column count does not match the header.";
    else if (!input.name || input.name.length > 200) error = "Enter a name of 1 to 200 characters.";
    else if (phone && !/^\+[1-9]\d{7,14}$/.test(phone)) error = "Use an E.164 phone number.";
    else if (input.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)) error = "Invalid email.";
    else if (!stages.includes(stage)) error = "Invalid stage.";
    else if (!["unknown","granted","withdrawn"].includes(consent) || consent !== "unknown" && !input.consent_evidence) error = "Invalid consent or missing evidence.";
    else if (identity && seen.has(identity)) error = "Repeated source and external ID in this file.";
    if (error) { errors.push({ row: index + 2, error }); continue; }
    if (identity) seen.add(identity);
    rows.push({ name: input.name, phone, email: input.email || null, company: input.company || null,
      source, external_id, stage, consent, consent_evidence: input.consent_evidence || null });
  }
  return { rows, errors };
}
