// Building permits of one parcel, as the Volusia County Property Appraiser received them from
// the county and its cities.
const exportUrl = 'https://vcpa.vcgov.org/files/database/CAMA_DATA_EXPORT.zip'
const clean = (value) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()

// The appraiser's codes for one kind of work.
const reasons = {
  ROOF: 'Roofing',
  MECH: 'MechanicalHVAC',
  ELEC: 'Electrical',
  GENR: 'Electrical',
  PLUM: 'Plumbing',
  GAS: 'GasInstallation',
  FENC: 'Fencing',
  SOLR: 'Solar',
  SWIM: 'PoolSpaInstallation',
  DEMO: 'Demolition',
  UTIL: 'UtilitiesConnection',
}
// These two also hold other work, which the description may name.
const broadReasons = { RES: 'ResidentialConstruction', COM: 'CommercialConstruction' }
// The first match wins. Descriptions that name no kind of work, such as MISCELLANEOUS, have none.
const descriptions = [
  [/^IMPACT (?:CITY|FEE)|PREPAID IMPACT|LICENSE|INSPECTION/, null],
  [/\bDEMO(?:LITION|LISH)?\b/, 'Demolition'],
  [/^(?:NEW |NC[ -]*)?(?:N?SFR|SFRD|SINGLE FAMILY)\b/, 'ResidentialConstruction'],
  [/^(?:TWO|5 OR MORE|3 & 4|2,3,& 4) FAMILY BL/, 'ResidentialConstruction'],
  [/\bMOBILE HOME\b/, 'MobileHomeRV'],
  [/\bSOLAR\b/, 'Solar'],
  // Not work beside a pool or below a roof, such as POOL FENCE or UNDER EXISTING ROOF
  [
    /^(?:(?:NEW|ADD|INSTALL|RES|RESIDENTIAL|CONCRETE|GUNITE|FIBERGLASS|(?:IN|ABOVE)[ -]?GROUND|SWIMMING) )*POOL(?:$| (?:PTO|IN ?GROUND|ABOVE GROUND|PERMIT|AND|WITH|W)\b)/,
    'PoolSpaInstallation',
  ],
  [/\bSCREEN|\bPOOL\b.*\bENCL|\bENCL.*\bPOOL\b/, 'ScreenEnclosure'],
  [
    /\bRE-? ?ROOF|^ROOF\b(?! OVER| MOUNT)|\b(?:NEW|REPLACE|REPAIR|SHINGLE|SLOPE) ROOF\b(?! OVER)/,
    'Roofing',
  ],
  [/\bWINDOWS?\b|\bDOORS?\b|\bSIDING\b/, 'ExteriorOpeningsAndFinishes'],
  [/\bSHUTTERS?\b|\bAWNINGS?\b/, 'ShutterAwning'],
  [/\bFENC(?:E|ING)\b/, 'Fencing'],
  [/^WELL\/PUMP/, 'WellPermit'],
  [/^MECHANICAL\b|\bHVAC\b|\bA\/C\b|\bAC (?:CH|SYSTEM|UNIT)|\bHEAT PUMP\b/, 'MechanicalHVAC'],
  [/^ELEC(?:TRIC(?:AL)?)?\b/, 'Electrical'],
  [/^PLUMBING\b|\bWATER HEATER\b/, 'Plumbing'],
  [/^GAS\b/, 'GasInstallation'],
  [/\bFIRE (?:ALARM|SPRINKLER|PROTECTION|SUPPRESSION)/, 'FireProtectionSystem'],
  [/\bDOCK\b|\bSEAWALL\b/, 'DockAndShore'],
  [/^TREE REMOVAL/, 'VegetationRemoval'],
  [/^DRIVEWAY/, 'DrivewayPermit'],
  [/^COUNTY UTILITIES|^UTILITY CONNECTION/, 'UtilitiesConnection'],
  [/^ADDITION$/, 'BuildingAddition'],
  [
    /^ADDITIONS\/ALTERATION|^AG EXEMPT STRUCTURE|^(?:STRU OTHER THAN|NON ?RESIDENTIAL)|\b(?:GARAGE|CARPORTS?|SHED|DECK|PATIO|SLAB|REMODEL|RENOVATION|ALTERATIONS?)\b/,
    'GeneralBuilding',
  ],
]

function permitOf(row, exported) {
  // An unusable date is left out, the permit is kept. 1905-03-14 is the bare number 1900.
  const date = (value) => (value && value >= '1910' && value <= exported ? value : null)
  const issued = date(row.PERMDT)
  const completed = date(row.COMPL_DATE)
  // A completion before the issue date contradicts itself.
  const work = clean(row.WORK_DESC).toUpperCase()
  const cancelled = /^\W*(?:CANCEL|VOID)/.test(work)
  const done = !cancelled && completed && (!issued || completed >= issued) ? completed : null
  const named = descriptions.find(([pattern]) => pattern.test(work))
  const type = reasons[row.WHY] ?? (named ? named[1] : (broadReasons[row.WHY] ?? null))
  return {
    // As written: on one parcel " 3491D" and "3491D" are two permits.
    permit_number: clean(row.NUM) ? row.NUM : null,
    permit_issue_date: issued,
    improvement_type: type,
    improvement_status: cancelled ? 'Cancelled' : done ? 'Completed' : 'Permitted',
    improvement_action: type === 'Demolition' ? 'Remove' : null,
    completion_date: done,
    contractor_type: null,
    is_owner_builder: /^(?:HOME ?)?OWNER\b/.test(clean(row.CONTRACTOR).toUpperCase()) || null,
  }
}

const suffixes =
  /^(?:ST|DR|CT|CIR|LN|AVE|BLVD|PKWY|HWY|RD|PL|WAY|TER|TRL|LOOP|RUN|CV|SQ|PT|PATH|XING|LNDG|BND|PARK|ALY|FWY|STA|VL|LDG)$/
const noStreet =
  /^$|^NO (?:ST(?:R?E+T|RESET)?|ROAD|SITUS|PHYSICAL ADDRESS)\b| - NO (?:ROAD|NAME)$|\bNOT AVAIL|^VACANT$|^MULTIPLE LOCATIONS$|^ALL (?:SUBDIVISION )?STREETS$|^RIGHT OF WAY$/
/** The first address of the parcel, as in the County group. A street that is missing or malformed stays empty. */
function address(situs) {
  const [number, more, pre, street, suffix, post, unitText, cityText, zip] = [
    'ADRNO',
    'ADRADD',
    'ADRDIR',
    'ADRSTR',
    'ADRSUF',
    'ADRSUF2',
    'UNITNO',
    'CITYNAME',
    'ZIP1',
  ].map((k) => clean(situs?.[k]).toUpperCase())
  const name = street.replace(/ \(PAPER\)$/, '')
  const unit = unitText.replace(/^(?:(?:UNIT|UT|APT|STE|SUITE) |# ?)/, '')
  const direction = /^(?:|N|NE|E|SE|S|SW|W|NW)$/
  const good =
    !noStreet.test(clean(street + ' ' + suffix)) &&
    !more &&
    /^\d*$/.test(number) &&
    direction.test(pre) &&
    direction.test(post) &&
    /^[A-Z0-9][A-Z0-9 .'-]*$/.test(name) &&
    /[A-Z]/.test(name) &&
    // The lexicon's own rule for street_name
    !/\b(?:NE|NW|SE|SW)\b|^[ENSW]\b|\b[ENSW]$/.test(name) &&
    (!suffix || suffix === 'TR' || suffixes.test(suffix)) &&
    // Words such as AV or ETAL in the unit column are not units.
    (!unitText || (/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(unit) && /^[A-Z]$|[1-9]/.test(unit)))
  return {
    street_number: (good && Number(number) && number) || null,
    street_name: good ? name : null,
    street_pre_directional_text: (good && pre) || null,
    street_post_directional_text: (good && post) || null,
    // In VCPA street names TR is always Trail; Terrace is TER.
    street_suffix_type:
      good && suffix ? (suffix === 'TR' ? 'Trl' : suffix[0] + suffix.slice(1).toLowerCase()) : null,
    unit_identifier: (good && unit) || null,
    // COUNTY means outside any city.
    city_name: cityText !== 'COUNTY' && /^[A-Z][A-Z '-]+$/.test(cityText) ? cityText : null,
    postal_code: /^3[2-4]\d{3}(?:-?\d{4})?$/.test(zip) ? zip.slice(0, 5) : null,
    plus_four_postal_code: null,
    state_code: 'FL',
    county_name: 'Volusia',
    country_code: 'US',
    route_number: null,
  }
}

function propertyOf(parcel) {
  const use = clean(parcel.LUC).slice(0, 2)
  const built = parcel.APRBLDG > 0
  return {
    parcel_identifier: parcel.ALT_ID,
    property_legal_description_text: null,
    property_type: ['04', '05'].includes(use)
      ? 'Unit'
      : built
        ? use === '02'
          ? 'ManufacturedHome'
          : 'Building'
        : 'LandParcel',
  }
}

export async function handler({ input, readCapture, writeJson, writeRelationship, reject }) {
  const captures = input.captures.captures
  const { name, request, provenance } = captures[0] ?? {}
  if (
    captures.length !== 1 ||
    name !== 'permits' ||
    request?.method !== 'GET' ||
    request.url !== exportUrl ||
    provenance?.source_id !== 'cama_export' ||
    provenance.kind !== 'extract'
  )
    return reject('UNEXPECTED_PERMIT_EXPORT')
  const { exported, parcel, situs, permits } = JSON.parse(await readCapture('permits'))
  const key = permits?.[0]?.PARID
  if (
    !/^\d+$/.test(key) ||
    !/^20\d\d-\d\d-\d\d$/.test(exported) ||
    [...permits, ...situs].some((row) => row.PARID !== key) ||
    (parcel && (parcel.PARID !== key || !/^\d{4}[A-Z0-9]{8}$/.test(parcel.ALT_ID))) ||
    (!parcel && permits.length !== 1)
  )
    return reject('MISMATCHED_PERMITS')

  const link = (type, from, to) =>
    writeRelationship({ type, from, to, name: 'relationship_' + from + '_' + to })
  async function emit(type, record, file = type) {
    await writeJson(file, record)
    await link(type + '_has_source_http_request', file, 'source_http_request')
  }
  await writeJson('source_http_request', request)
  await link(
    'source_http_request_has_source_document',
    'source_http_request',
    input.capture_documents.permits,
  )
  await emit('normalized_address', address(situs[0]))
  // The appraiser no longer lists some parcels; its own key is the only number left.
  const owner = parcel ? 'property' : 'parcel'
  await emit(owner, parcel ? propertyOf(parcel) : { parcel_identifier: key })

  const companies = new Map()
  for (const [i, row] of permits.entries()) {
    const file = 'property_improvement_' + (i + 1)
    await emit('property_improvement', permitOf(row, exported), file)
    await link(owner + '_has_property_improvement', owner, file)
    // The lexicon allows one address for each group, and all permits here are on the same parcel.
    if (!i) await link('property_improvement_has_address', file, 'normalized_address')
    const contractor = clean(row.CONTRACTOR).toUpperCase()
    // Other names may be private persons.
    if (!/\b(?:LLC|INC|CORP|CORPORATION|LTD|LLP)\.?$/.test(contractor)) continue
    if (!companies.has(contractor)) {
      companies.set(contractor, 'company_' + (companies.size + 1))
      await emit(
        'company',
        { name: contractor, sunbiz_document_number: null },
        companies.get(contractor),
      )
    }
    await link('property_improvement_has_contractor', file, companies.get(contractor))
  }
}
