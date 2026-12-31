const url = 'https://c.lakecountyfl.gov/offices/building_services/permit_activity_reports/permits_issued_by_type.aspx'

// The county's permit types. Zoning, signs, tents, towers, plan reviews and changes of use have no type in the lexicon.
// Neither do PW and AL, which the county also used for antennas and burglar alarms.
const types = {
  Roofing: 'RF RFR RFC CRF CRFW ROR ROC ARO',
  ResidentialConstruction: 'SF SFW SA TF TR FF FFW RA ARSR',
  CommercialConstruction: 'OB OBW SR SRW SS SSW SC SCW SE SEW HI HIW HM HMW IB IBW PG PGW CR CRW AR ARW ARSC BO BOW CA CAW ASC SBC FDC',
  BuildingAddition: 'GA ADR ADC',
  GeneralBuilding: 'RD NR NRW CD OS SB SBR ASR GHR GHC FD FDW FDR CC CCR CCC RW ACR ACC WFR WFC WFRW WFCW',
  MechanicalHVAC: 'MC MCR MACR MACC MCC MCCA CMC MKHC MWIC BGMC',
  Electrical: 'EL ELR ELC ELRA CEL LV LVAS GER GEC BGEL',
  Plumbing: 'PL PLR PLC CPL BGPL DWTS',
  GasInstallation: 'GS GSR GSC CGS FT FTW',
  PoolSpaInstallation: 'RP POR POC CP CPW PAG CPM PMC PMR PR PA',
  ScreenEnclosure: 'PER PEC',
  ExteriorOpeningsAndFinishes: 'WD WDR WDC VS VSR VSC BGWD',
  Solar: 'SL SLVR SLVC SLTR SLTC SLRR BGSL',
  LandscapeIrrigation: 'IR IRR IRC',
  FireProtectionSystem: 'FS FSR FSC FSA FALR FALC FAAE FAC FE FEPE FMR FMC WT ERCS LL SP',
  MobileHomeRV: 'MH MHW MK AM PM',
  StructureMove: 'MV MVW',
  Demolition: 'DM',
  DockAndShore: 'MRNR MRNC',
  SiteDevelopment: 'SD',
}
const actions = {
  New: 'SF SFW SA TF POR PAG POC',
  Addition: 'GA ADR ADC',
  Alteration: 'RA ARSR ARSC BO BOW CPM PMC PMR FSA FAAE',
  Replacement: 'RF RFR RFC CRF CRFW MACR MACC MCCA ELRA',
  Repair: 'PR',
  Remove: 'DM PA',
}
// An expired or closed permit does not say what became of the work.
const statuses = {
  Completed: 'COED FINAL FINALED', Cancelled: 'CANCEL VOID REVOKE', InProgress: 'INSPECT',
  Permitted: 'ISSUED RENEWED', Planned: 'APPLY READY', OnHold: 'SUSPEND',
}
const find = (map, code) => Object.keys(map).find(key => map[key].split(' ').includes(code)) ?? null

const suffixes = {
  Ave: 'AV AVE AVENUE', Aly: 'ALLEY ALY', Blvd: 'BV BLVD BOULEVARD', Bnd: 'BEND BND', Cir: 'CR CIR CIRCLE', Ct: 'CT COURT',
  Cv: 'COVE CV', Dr: 'DR DRIVE', Hwy: 'HY HWY HIGHWAY', Ln: 'LN LANE', Lndg: 'LANDING LNDG', Loop: 'LP LOOP', Pass: 'PASS',
  Path: 'PATH', Pkwy: 'PY PKWY PARKWAY', Pl: 'PL PLACE', Pt: 'PT', Rd: 'RD ROAD', Run: 'RUN', Sq: 'SQ SQUARE',
  St: 'ST STREET', Ter: 'TER TERR TERRACE', Trl: 'TL TRL TRAIL', Walk: 'WALK', Way: 'WY WAY',
}
const suffixOf = word => find(suffixes, word)
const direction = /^(?:N|S|E|W|NE|NW|SE|SW)$/

/** The site as "number direction street suffix  unit". It has no city, and a street that cannot be read stays empty. */
function site(text) {
  // The appraiser writes US HIGHWAY and GRACES, the county's list also U.S. HWY. and GRACE'S.
  const [, number, pre, rest] = /^(\d*) *(?:([NS][EW]?|[EW]) +(?=\S))?(.*?) *$/.exec(text.toUpperCase().replace(/[.']/g, ''))
  // Two spaces or more come before the unit, and sometimes before the suffix or a route number.
  const [, street, unit] = /^(.*\S) {2,}(\S+(?: \S+)*)$/.exec(rest.replace(/^((?:(?:US|STATE|COUNTY|OLD) +)*(?:HWY|HIGHWAY|ROAD|CR|SR)) +(?=\d)/, '$1 ')) ?? [, rest, '']
  // The county's list writes GRAYS AIRPORT RD as GRAY S AIRPORT RD too, and adds a town in parentheses.
  // The street may have a unit too, as in US HIGHWAY 27 LOT 153    153.
  let inner = ''
  const words = street.replace(/\([^)]*\)/g, ' ').replace(/([A-Z]{3}) S (?=[A-Z])/g, '$1S ')
    .replace(/(?: -)? +(?:LOT|UNIT|STE|SUITE|APT|BLDG)\b(?: +(\S*\d\S*)(?: WEST)?)?/g, (_, found = '') => { inner = found.replace('-', ''); return '' })
    .trim().split(/ +/)
  const both = !suffixOf(words.at(-1)) && suffixOf(unit)
  if (both) words.push(unit)
  // LOT 3    3C is 3C. Two units that differ are none.
  const own = both || !unit ? inner : unit
  const [, id] = /^(?:(?:UNIT|APT|STE|SUITE|LOT|BLDG|BLD|TRACT)\b)?[ #]*([A-Z]{0,2}-?\d+(?:-?[A-Z])?|[A-Z])$/.exec(own) ?? []
  const post = words.length > 1 && direction.test(words.at(-1)) ? words.pop() : null
  const suffix = words.length > 1 ? suffixOf(words.at(-1)) : null
  if (suffix) words.pop()
  const name = words.join(' ')
  const good = /^[A-Z0-9][A-Z0-9 &\/-]*$/.test(name) && (/[A-Z]/.test(name) || suffix === 'Hwy') &&
    // The first three are the lexicon's own rule.
    !/\b(?:NE|NW|SE|SW)\b|^[NSEW]\b|\b[NSEW]$|^SEE\b|CONFIDENTIAL|RIGHT OF WAY|PO BOX|\b(?:UNKNOWN|UNASSIGNED|VACANT|COMMON AREA|NO ADDRESS|LINES|TBD)\b/.test(name)
  return {
    street_number: good && Number(number) ? number : null,
    street_pre_directional_text: (good && pre) || null,
    street_name: good ? name : null,
    street_suffix_type: good ? suffix : null,
    street_post_directional_text: good ? post : null,
    // The list repeats some house numbers as the lot, and a lone N, S, E or W may be a direction.
    unit_identifier: good && id?.replace('-', '').startsWith(inner) && id !== number && !direction.test(id) ? id : null,
    route_number: null, city_name: null, postal_code: null, plus_four_postal_code: null,
    county_name: 'Lake', state_code: 'FL', country_code: 'US',
  }
}

function day(text) {
  const parts = /^(\d\d?)\/(\d\d?)\/(\d{4}) /.exec(text)
  return parts ? [parts[3], parts[1].padStart(2, '0'), parts[2].padStart(2, '0')].join('-') : null
}

export async function handler({ input, readCapture, writeJson, writeRelationship, reject, map }) {
  const captures = input.captures.captures
  const request = captures[0]?.request
  if (captures.length !== 1 || captures[0].name !== 'permit' || request?.method !== 'POST' || request.url !== url ||
      !/(?:^|&)__EVENTTARGET=lbExcelExport(?:&|$)/.test(request.body))
    return reject('INVALID_PERMIT_REQUEST')
  const row = JSON.parse(await readCapture('permit'))
  if (!/^\d+$/.test(row.PERMIT_NBR)) return reject('INVALID_PERMIT_NUMBER')
  let folio = row.FOLIO_NBR.trim().replace(/-/g, '')
  if (/^\d-/.test(row.FOLIO_NBR) && row.SECTION.trim() === '0' + folio[0]) folio = '0' + folio
  if (/\bTEST\b/.test(row.ADDR)) return reject('TEST_PERMIT')
  // Section, township and range. The last two are never 00.
  if (!/^\d\d(?!00)\d\d(?!00)\d\d[A-Z0-9]{12}$/.test(folio)) return reject('INVALID_PARCEL_IDENTIFIER')

  const type = row.MASTER_PLAN ? 'MP' : row.TYPE.trim()
  const status = find(statuses, row.STATUS.trim())
  const [applied, issued, final] = [row.APPL_DATE, row.ISSD_DATE, row.FINL_DATE].map(day)
  await writeJson('address', site(row.ADDR))
  // Attribute each written field to the permit columns that supplied it.
  const cite = (entity, value, keys) => {
    for (const [field, from] of Object.entries(keys))
      if (value[field] != null) for (const k of [].concat(from)) map('permit', [k], { entity, field })
  }
  await writeJson('parcel', { parcel_identifier: folio })
  cite('parcel', { parcel_identifier: folio }, { parcel_identifier: folio === row.FOLIO_NBR.trim().replace(/-/g, '') ? 'FOLIO_NBR' : ['FOLIO_NBR', 'SECTION'] })
  const kind = row.MASTER_PLAN ? 'MASTER_PLAN' : 'TYPE'
  const improvement = {
    permit_number: row.PERMIT_NBR,
    // An application after the issue date contradicts itself.
    application_received_date: issued && issued < applied ? null : applied,
    permit_issue_date: issued,
    // A completion before the issue date contradicts itself.
    completion_date: status === 'Completed' && final && !(final < issued) ? final : null,
    improvement_type: find(types, type),
    improvement_status: status,
    improvement_action: find(actions, type),
    contractor_type: null,
    // Some applications of owners name a contractor, see the assembler for DBA.
    is_owner_builder: (row.APPL_TYPE === 'OW' && row.DBA === '') || null,
  }
  await writeJson('property_improvement', improvement)
  cite('property_improvement', improvement, {
    permit_number: 'PERMIT_NBR', application_received_date: 'APPL_DATE', permit_issue_date: 'ISSD_DATE',
    completion_date: ['FINL_DATE', 'STATUS'], improvement_type: kind, improvement_status: 'STATUS', improvement_action: kind,
    is_owner_builder: ['APPL_TYPE', 'DBA'],
  })
  // The state fields of the form, 30 kB long, stay in the prepared archive.
  await writeJson('source_http_request', {
    ...request, body: request.body.split('&').filter(field => !/^__(?!EVENTTARGET)/.test(field)).join('&'),
  })
  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  await link('parcel_has_property_improvement', 'parcel', 'property_improvement')
  await link('property_improvement_has_address', 'property_improvement', 'address')
  await link('property_improvement_has_source_http_request', 'property_improvement', 'source_http_request')
  await link('source_http_request_has_source_document', 'source_http_request', input.capture_documents.permit)
  if (row.DBA) {
    await writeJson('company', { name: row.DBA.trim(), sunbiz_document_number: null })
    cite('company', { name: row.DBA }, { name: 'DBA' })
    await link('property_improvement_has_contractor', 'property_improvement', 'company')
  }
}
