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
// Only what a description starts with, after sizes and words like these, is its kind of work. Later
// words often name other work, as in UNDER EXISTING ROOF or DEMO BY OTHERS. The first match wins.
const filler =
  /^(?:[^A-Z]|(?:A(?!\/)|AN|THE|OF|R|X|FT|SF|SQ|TON|SEER|HIGH|DOUBLE|NEW|ADD|ADDING|INSTALL|INSTALLING|INSTALLATION|REPLACE|REPLACING|REPLACEMENT|REPAIR|REBUILD|CONSTRUCT|BUILD|REMOVE (?:AND|&) REPLACE|CHANGE ?OUT|CHG OUT|EXISTING|EXTENDED|COVERED|RES|REZ|RESIDENTIAL|COMMERCIAL|HURRICANE|MATT|MATTHEW|STORM|DAMAGE|CONCRETE|PAVER|WOOD|WOODEN|VINYL|PVC|ALUM|ALUMINUM|FRAME|MOTORIZED|(?:ELECTRIC )?ROLL ?(?:DOWN)?)(?![A-Z]))+/
const descriptions = [
  [/^IMPACT (?:CITY|FEE)|^PREPAID IMPACT|LICENSE|INSPECTION/, null],
  [
    /^(?:(?:SFR|OTHER BLDGS|INTERIOR|INT|PARTIAL|EXPLORATORY|HOUSE|BLDG|MH) )?DEMO(?:LITION|LISH)?\b(?!.*\b(?:REPLAC|NEW|REBUILD))/,
    'Demolition',
  ],
  [
    /^(?:NC[ -]*)?(?:N?SFR|SFRD|SINGLE FAMILY|FAMILY BL|TWO FAMILY BL|OR MORE FAMILY BL)/,
    'ResidentialConstruction',
  ],
  [/^MOBILE HOME\b(?! PARK)/, 'MobileHomeRV'],
  [/^(?:ROOF MOUNTED )?SOLAR\b/, 'Solar'],
  [
    /^(?:(?:GUNITE|FIBERGLASS|(?:IN|ABOVE)[ -]?GROUND|CONCRETE|SWIMMING) )*POOL(?:$| (?:&|(?:PTO|IN ?GROUND|ABOVE GROUND|PERMIT|AND|WITH|W)\b))/,
    'PoolSpaInstallation',
  ],
  [
    /^(?:POOL )?SCREEN(?:ED)?\b(?! (?:DOOR|PANEL))|^SCRN ENCL|^(?:SWIMMING )?POOL (?:\w+ )?ENCL|^ENCLOSURE (?:FOR|OVER|AROUND) POOL/,
    'ScreenEnclosure',
  ],
  [/^(?:(?:SHINGLE|METAL|TILE|LOW SLOPE) )?(?:RE-? ?ROOF|ROOF(?:$| REP(?:AIR|LACE)))/, 'Roofing'],
  [
    /^(?:(?:SINGLE|EXTERIOR|ENTRY|FRONT|REAR|BACK|SIDE|PATIO|GARAGE|SLIDING GLASS|IMPACT) )*(?:WINDOWS?|DOORS?|SIDING)\b/,
    'ExteriorOpeningsAndFinishes',
  ],
  [/^(?:ACCORDION )?(?:SHUTTERS?|AWNINGS?)\b/, 'ShutterAwning'],
  [/^(?:(?:CHAIN ?LINK|PRIVACY|POOL) )*FENC(?:E|ING)\b/, 'Fencing'],
  [/^WELL\/PUMP/, 'WellPermit'],
  [
    /^(?:ROOF ?TOP )?(?:MECHANICAL\b|HVAC\b|A\/C\b|AC (?:CH|SYSTEM|UNIT)|HEAT PUMP\b)/,
    'MechanicalHVAC',
  ],
  [/^(?:PLUMBING|(?:HOT |GALLON |TANKLESS |ELECTRIC )*WATER HEATER)\b/, 'Plumbing'],
  [/^ELEC(?:TRIC(?:AL)?)?\b/, 'Electrical'],
  [/^GAS\b(?! STATION| CANOPY)/, 'GasInstallation'],
  [/^FIRE (?:ALARM|SPRINKLER|PROTECTION|SUPPRESSION)/, 'FireProtectionSystem'],
  [/^(?:(?:BOAT|PRIVATE|FLOATING) )*(?:DOCK|SEAWALL)\b/, 'DockAndShore'],
  [/^TREE REMOVAL/, 'VegetationRemoval'],
  [/^DRIVEWAY/, 'DrivewayPermit'],
  [/^COUNTY UTILITIES|^UTILITY CONNECTION/, 'UtilitiesConnection'],
  [/^ADDITION$/, 'BuildingAddition'],
  [
    /^ADDITIONS\/ALTERATION|^AG EXEMPT STRUCTURE|^STRU OTHER THAN|^NON ?RESIDENTIAL|^(?:(?:DETACHED|ATTACHED|INTERIOR|KITCHEN|BATH|BATHROOM|BUILDING) )*(?:GARAGE|CARPORTS?|SHED|DECK|PATIO|SLAB|REMODEL|RENOVATION|ALTERATIONS?)\b/,
    'GeneralBuilding',
  ],
]
// Not a company such as HOMEOWNER'S INC
const ownerBuilder = /^(?:HOME ?)?OWNER\b(?!')/
// This permit itself is cancelled, not an earlier one that the description refers to.
const cancelledPermit =
  /^(?:[\W\d]|COUNTY )*(?:CANCEL|VOID)|(?:[-(/*.]|\b(?:PERMIT|FOLDER)(?: WAS| IS)?) *(?:CANCEL(?:L?ED)?|VOID(?:ED)?)\b(?! PERMIT| APPLICATION| FILL)|\b(?:CANCELL?ED|VOID)$/
const otherPermit = /\b(?:ORIGINAL|OLD|PRIOR|LAST|REPLACES)\b|#\d/

// Whether the description names a kind of work.
const named = (row) => {
  const subject = clean(row.WORK_DESC).toUpperCase().replace(filler, '')
  return descriptions.find(([pattern]) => pattern.test(subject))?.[1] != null
}

function permitOf(row, exported) {
  // An unusable date is left out, the permit is kept. 1905-03-14 is the bare number 1900.
  const date = (value) => (value && value >= '1910' && value <= exported ? value : null)
  const issued = date(row.PERMDT)
  const completed = date(row.COMPL_DATE)
  // A completion before the issue date contradicts itself.
  const work = clean(row.WORK_DESC).toUpperCase()
  const cancelled = cancelledPermit.test(work) && !otherPermit.test(work)
  const done = !cancelled && completed && (!issued || completed >= issued) ? completed : null
  const subject = work.replace(filler, '')
  const named = descriptions.find(([pattern]) => pattern.test(subject))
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
    is_owner_builder: ownerBuilder.test(clean(row.CONTRACTOR).toUpperCase()) || null,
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
    ...(parcel.LIVUNIT > 0 && { number_of_units: parcel.LIVUNIT }),
  }
}

export async function handler({ input, map, readCapture, writeJson, writeRelationship, reject }) {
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
  // Map each written field of an entity to the export columns it was read from.
  const trace = (entity, record, path, row, sources) => {
    for (const [field, keys] of Object.entries(sources))
      if (record[field] != null)
        for (const key of keys.split(' '))
          if (clean(row?.[key])) map('permits', [...path, key], { entity, field })
  }
  const site = address(situs[0])
  const siteSources = {
    street_number: 'ADRNO',
    street_name: 'ADRSTR',
    street_pre_directional_text: 'ADRDIR',
    street_post_directional_text: 'ADRSUF2',
    street_suffix_type: 'ADRSUF',
    unit_identifier: 'UNITNO',
    city_name: 'CITYNAME',
    postal_code: 'ZIP1',
  }
  // A site without any value from the export is written for the group, but not cited.
  if (Object.keys(siteSources).some((field) => site[field] != null)) {
    trace('normalized_address', site, ['situs', 0], situs[0], siteSources)
    await emit('normalized_address', site)
  } else await writeJson('normalized_address', site)
  // The appraiser no longer lists some parcels; its own key is the only number left.
  const owner = parcel ? 'property' : 'parcel'
  const ownerRecord = parcel ? propertyOf(parcel) : { parcel_identifier: key }
  if (parcel)
    trace('property', ownerRecord, ['parcel'], parcel, {
      parcel_identifier: 'ALT_ID',
      property_type: 'LUC APRBLDG',
      number_of_units: 'LIVUNIT',
    })
  else trace('parcel', ownerRecord, ['permits', 0], permits[0], { parcel_identifier: 'PARID' })
  await emit(owner, ownerRecord)

  const companies = new Map()
  for (const [i, row] of permits.entries()) {
    const file = 'property_improvement_' + (i + 1)
    const permit = permitOf(row, exported)
    // The type comes from the appraiser's reason code, or else from the description.
    const kind = !reasons[row.WHY] && named(row) ? 'WORK_DESC' : 'WHY'
    trace(file, permit, ['permits', i], row, {
      permit_number: 'NUM',
      permit_issue_date: 'PERMDT',
      improvement_type: kind,
      improvement_action: kind,
      completion_date: 'COMPL_DATE',
      is_owner_builder: 'CONTRACTOR',
      ...(permit.improvement_status === 'Cancelled' && { improvement_status: 'WORK_DESC' }),
      ...(permit.improvement_status === 'Completed' && { improvement_status: 'COMPL_DATE' }),
    })
    await emit('property_improvement', permit, file)
    await link(owner + '_has_property_improvement', owner, file)
    // The lexicon allows one address for each group, and all permits here are on the same parcel.
    if (!i) await link('property_improvement_has_address', file, 'normalized_address')
    const contractor = clean(row.CONTRACTOR).toUpperCase()
    // Other names may be private persons.
    if (
      ownerBuilder.test(contractor) ||
      !/\b(?:LLC|INC|CORP|CORPORATION|LTD|LLP)\.?$/.test(contractor)
    )
      continue
    if (!companies.has(contractor)) {
      companies.set(contractor, 'company_' + (companies.size + 1))
      map('permits', ['permits', i, 'CONTRACTOR'], {
        entity: companies.get(contractor),
        field: 'name',
      })
      await emit(
        'company',
        { name: contractor, sunbiz_document_number: null },
        companies.get(contractor),
      )
    }
    await link('property_improvement_has_contractor', file, companies.get(contractor))
  }
}
