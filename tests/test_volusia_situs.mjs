import test from 'node:test'
import assert from 'node:assert/strict'

const layer =
  'https://maps5.vcgov.org/arcgis/rest/services/Open_Data/Open_Data_3/FeatureServer/34/query'
const gisRow = {
  OBJECTID: 7,
  ALTKEY: 1234567,
  PARID: '1234567',
  ALT_ID: '123400000010',
  PC: '0100',
  ADRNO: 100,
  ADRSTR: 'SAMPLE OAK',
  ADRSUF: 'DR',
  CITYNAME: 'DAYTONA BEACH',
  STATECODE: 'FL',
  ZIP1: '32114',
  ADDRFULL: '100 SAMPLE OAK DR',
  BLDGCOUNT: 1,
  LIVUNIT: 1,
  LASTSALEDT: 1577836800000,
}
const gis = (row) => ({
  capture: {
    name: 'ownership',
    provenance: { source_id: 'ownership_pages', kind: 'extract' },
    request: {
      method: 'GET',
      url: layer,
      multiValueQueryString: Object.fromEntries(
        Object.entries({
          where: '1=1',
          orderByFields: 'OBJECTID ASC',
          resultRecordCount: '1000',
          outFields: '*',
          returnGeometry: 'true',
          outSR: '4326',
          f: 'json',
        }).map(([k, v]) => [k, [v]]),
      ),
    },
  },
  text: JSON.stringify({ features: [{ attributes: row }] }),
})
const csv = (row) => {
  const amounts = { LANDJUST: 1, IMPRJUST: 0, TOTJUST: 1, STXBL: 1, COTXBL: 1, CITXBL: 1 }
  const cells = { TAXYR: '2027', ROLL: 'REAL', ...amounts, ...row }
  const line = (values) => values.map((v) => `"${v ?? ''}"`).join(',')
  return {
    capture: {
      name: 'roll',
      request: {
        method: 'POST',
        url: 'https://vcpa.vcgov.org/api/export/parcel',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `search_type=rpc&short_parcel_id=${row.ALT_ID}`,
      },
    },
    text: `${line(Object.keys(cells))}\n${line(Object.values(cells))}\n`,
  }
}

const land = { PC: '0000', BLDGCOUNT: 0 }
// Without a clear street only the city and ZIP are written.
const unclear = {
  street_number: null, street_pre_directional_text: null, street_name: null, street_suffix_type: null,
  street_post_directional_text: null, unit_identifier: null, city_name: 'DAYTONA BEACH', postal_code: '32114',
}
const cases = [
  ['plain address', {}, { street_number: '100', street_name: 'SAMPLE OAK', street_suffix_type: 'Dr' }],
  ['unit printed first', { PC: '0400', UNITNO: '5D', ADDRFULL: '5D-100 SAMPLE OAK DR' }, { street_number: '100', unit_identifier: '5D' }],
  ['unit with its label', { PC: '0400', UNITNO: 'UT 17', ADDRFULL: 'UT 17-100 SAMPLE OAK DR' }, { unit_identifier: '17' }],
  ['unit with #', { UNITNO: '#C', ADDRFULL: '#C-100 SAMPLE OAK DR' }, { unit_identifier: 'C' }],
  ['unit label repeated last', { UNITNO: 'UT 17', ADDRFULL: '100 SAMPLE OAK DR UT 17' }, { unit_identifier: '17' }],
  ['unit label only printed', { UNITNO: '17', ADDRFULL: '100 SAMPLE OAK DR UT 17' }, { unit_identifier: '17' }],
  ['labelled penthouse first', { UNITNO: 'UNIT PH', ADDRFULL: 'UNIT PH-100 SAMPLE OAK DR' }, { unit_identifier: 'PH' }],
  ['labelled penthouse', { UNITNO: 'PH', ADDRFULL: '100 SAMPLE OAK DR UNIT PH' }, { unit_identifier: 'PH' }],
  ['unit first that looks like the trailing direction', { UNITNO: 'S', ADDRFULL: 'S-100 SAMPLE OAK DR S' }, { unit_identifier: 'S', street_post_directional_text: 'S' }],
  ['unit last that looks like a direction', { UNITNO: 'S', ADDRFULL: '100 SAMPLE OAK DR S' }, { unit_identifier: 'S', street_post_directional_text: null }],
  ['TR is Trail', { ADRSUF: 'TR', ADDRFULL: '100 SAMPLE OAK TR' }, { street_suffix_type: 'Trl' }],
  ['trailing direction', { ADDRFULL: '100 SAMPLE OAK DR S' }, { street_suffix_type: 'Dr', street_post_directional_text: 'S' }],
  ['unit first and trailing direction', { UNITNO: '311', ADRSTR: 'US HWY 1', ADRSUF: '', ADDRFULL: '311-100 US HWY 1 N' }, { street_name: 'US HWY 1', street_suffix_type: null, street_post_directional_text: 'N', unit_identifier: '311' }],
  ['vacant land without a number', { ...land, ADRNO: '', ADDRFULL: 'SAMPLE OAK DR' }, { street_number: null, street_name: 'SAMPLE OAK' }],
  ['vacant land numbered 0', { ...land, ADRNO: 0, ADDRFULL: '0 SAMPLE OAK DR' }, { street_number: null, street_name: 'SAMPLE OAK' }],
  ['unbuilt (paper) street', { ...land, ADRNO: '', ADRSTR: 'EUCALYPTUS (PAPER)', ADRSUF: 'LN', ADDRFULL: 'EUCALYPTUS (PAPER) LN' }, { street_name: 'EUCALYPTUS', street_suffix_type: 'Ln' }],
  ['unincorporated county is no city', { CITYNAME: 'COUNTY', ZIP1: '' }, { city_name: null, postal_code: null }],
  ['a street named No Name Key', { ADRSTR: 'NO NAME KEY', ADDRFULL: '100 NO NAME KEY DR' }, { street_name: 'NO NAME KEY' }],
  ['land on a street named after a lake', { ...land, ADRNO: '', ADRSTR: 'LAKE BUTLER', ADDRFULL: 'LAKE BUTLER DR' }, { street_name: 'LAKE BUTLER' }],
  ['land on Lake Drive', { ...land, ADRNO: '', ADRSTR: 'LAKE', ADDRFULL: 'LAKE DR' }, { street_name: 'LAKE' }],
  ['a street that only starts like a note', { ADRSTR: 'NO STRESS', ADDRFULL: '100 NO STRESS DR' }, { street_name: 'NO STRESS' }],

  ['building without a number', { ADRNO: '', ADDRFULL: 'SAMPLE OAK DR' }, { street_number: null, street_name: 'SAMPLE OAK' }],
  ['building numbered 0', { ADRNO: 0, ADDRFULL: '0 SAMPLE OAK DR' }, { street_number: null, street_name: 'SAMPLE OAK' }],
  ['condo without a unit', { PC: '0400' }, { street_number: '100', street_name: 'SAMPLE OAK', unit_identifier: null }],
  ['malformed unit', { UNITNO: 'ET AL', ADDRFULL: 'ET AL-100 SAMPLE OAK DR' }, { street_number: '100', street_name: 'SAMPLE OAK', unit_identifier: null }],
  ['unit that is a street word', { UNITNO: 'AV', ADDRFULL: 'AV-100 SAMPLE OAK DR' }, { street_number: '100', street_name: 'SAMPLE OAK', unit_identifier: null }],
  ['conflicting full address', { ADDRFULL: '102 SAMPLE OAK DR' }, unclear],
  ['longer street that ends in the unit', { UNITNO: 'S', ADRSUF: '', ADDRFULL: '100 SAMPLE OAKS' }, unclear],
  ['road without access', { ...land, ADRNO: '', ADRSTR: 'SR 44 (NO ACCESS)', ADRSUF: '', ADDRFULL: 'SR 44 (NO ACCESS)' }, unclear],
  ['malformed city', { CITYNAME: 'COUNTY SPLIT 022' }, { street_name: 'SAMPLE OAK', city_name: null, postal_code: '32114' }],
  ['city the lexicon refuses', { CITYNAME: 'PT. ORANGE' }, { street_name: 'SAMPLE OAK', city_name: null }],
  ['a street named by a letter', { ADRSTR: 'AVENUE W', ADRSUF: '', ADDRFULL: '100 AVENUE W' }, { street_number: '100', street_name: 'AVENUE W' }],
  ['a second house number in the unit', { UNITNO: '& 102', ADDRFULL: '& 102-100 SAMPLE OAK DR' }, { street_number: '100', street_name: 'SAMPLE OAK', unit_identifier: null }],
  ['half a house number', { UNITNO: '1/2', ADDRFULL: '1/2-100 SAMPLE OAK DR' }, { street_number: '100', unit_identifier: '1/2' }],
  ['street name the lexicon refuses', { ADRSTR: 'SAMPLE W', ADRSUF: '', ADDRFULL: '100 SAMPLE W' }, unclear],
  ['a note with a number', { ADRSTR: 'NO STREET', ADRSUF: '', ADDRFULL: '100 NO STREET' }, unclear],
  ['no street, city or ZIP', { ADRSTR: 'NO STREET', ADRSUF: '', ADDRFULL: 'NO STREET', CITYNAME: 'COUNTY', ZIP1: '' }, 'NO_LOCAL_ADDRESS'],
  ['no full address to compare', { ADDRFULL: '', CITYNAME: 'COUNTY', ZIP1: '' }, { street_number: '100', street_name: 'SAMPLE OAK', city_name: null, postal_code: null }],
  ['a 0 that the full address leaves out', { ADRNO: 0, ADDRFULL: 'SAMPLE OAK DR' }, { street_number: null, street_name: 'SAMPLE OAK' }],
  ['a placeholder without a full address', { ADRNO: '', ADRSTR: 'UNKNOWN', ADRSUF: '', ADDRFULL: '' }, unclear],
  ['an unassigned unit', { UNITNO: 'UNASSIGNED', ADDRFULL: 'UNASSIGNED-100 SAMPLE OAK DR' }, { street_name: 'SAMPLE OAK', unit_identifier: null }],
  ['an unknown unit', { UNITNO: 'UNKNOWN', ADDRFULL: 'UNKNOWN-100 SAMPLE OAK DR' }, { street_number: '100', street_name: 'SAMPLE OAK', unit_identifier: null }],
  ['another state', { STATECODE: 'GA', CITYNAME: 'ATLANTA', ZIP1: '32114' }, 'NO_LOCAL_ADDRESS'],
  ['malformed ZIP', { ZIP1: '99999' }, { street_name: 'SAMPLE OAK', city_name: 'DAYTONA BEACH', postal_code: null }],
  ...[
    'NO STREET', 'NO ST', 'NO SITUS', 'NO PHYSICAL ADDRESS', 'NO STEET', 'NO STRESET', 'NO ST S071', 'NO ROAD', '',
    'PROPERTY LOCATION IS NOT AVAIL', 'VACANT', 'MULTIPLE LOCATIONS', 'ST JOHNS RIVER - NO ROAD',
    'ALL SUBDIVISION STREETS', 'RIGHT OF WAY', 'HALIFAX RIVER', 'LAKE - NO NAME', 'LAKE BUTLER', 'FEC RR',
  ].map((name) => [
    `no street: "${name}"`,
    { ...land, ADRNO: '', ADRSTR: name, ADRSUF: '', ADDRFULL: name },
    unclear,
  ]),
]

async function run(transform, evidence, change) {
  const { handler } = await import(`../states/FL/Volusia/transforms/${transform}/handler.js`)
  const row = { ...gisRow, ...change }
  const { capture, text } = evidence(row)
  const written = {}
  const outcome = []
  const stop = (kind) => (reason) => void outcome.push(kind, reason)
  await handler({
    input: { captures: { request_identifier: row.ALT_ID, captures: [capture] } },
    readCapture: async () => text,
    writeJson: async (key, data) => void (written[key] = data),
    writeRelationship: async () => {},
    map: (_, path, { entity, field }) =>
      assert.ok(written[entity]?.[field] !== null, `${path} maps to empty ${entity}.${field}`),
    skip: stop('skip'),
    reject: stop('reject'),
    block: stop('block'),
  })
  return { written, outcome }
}

for (const [transform, evidence] of [['property_roll', gis], ['transfers_roll', gis], ['tax', csv]])
  for (const [name, change, expected] of cases)
    test(`${transform}: ${name}`, async () => {
      const { written, outcome } = await run(transform, evidence, change)
      // A skip would let the node delete the only copy of the parcel's evidence.
      if (typeof expected === 'string') return assert.deepEqual(outcome, ['reject', expected])
      assert.deepEqual(outcome, [])
      for (const [field, value] of Object.entries(expected))
        assert.equal(written.normalized_address[field], value, field)
    })

// The mailing address is optional, so one the lexicon refuses must not cost the parcel.
for (const [mail, city, street] of [
  ['12 SAMPLE PINE ST', 'ORLANDO', 'SAMPLE PINE'],
  ['12 N W 90TH ST', 'ORLANDO'],
  ['12 SAMPLE PARK E BLVD', 'ORLANDO'],
  ['12 SAMPLE PINE TR', 'ORLANDO'],
  ['12 SAMPLE PINE ALY', 'ORLANDO'],
  ['12 SAMPLE PINE ST', 'ST. LOUIS'],
])
  test(`property_roll: mailing address ${mail}, ${city}`, async () => {
    const { written, outcome } = await run('property_roll', gis, {
      OWNER1: 'SAMPLE OWNER LLC',
      MAILADDR1: mail,
      MAILCITY: city,
      MAILSTATE: 'FL',
      MAILZIP: '32801',
    })
    assert.deepEqual(outcome, [])
    assert.equal(written.company.name, 'SAMPLE OWNER LLC')
    assert.equal(written.normalized_address_2?.street_name, street)
  })
