const origin = 'https://aca-prod.accela.com'
const exportUrl = origin + '/INDY/Export2CSV.ashx'
function iso(date) {
  const m = /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(date)
  if (!m) throw Error('Missing case date')
  const value = [m[3], m[1], m[2]].join('-')
  if (new Date(value).toISOString().slice(0, 10) !== value) throw invalidSourceRecord;
  return value
}
function parse(text) {
  const rows = []
  let quoted = false,
    row = [],
    field = ''
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        field += '"'
        i++
      } else quoted = !quoted
    } else if (!quoted && (c === ',' || c === '\n')) {
      row.push(field.trim())
      field = ''
      if (c === '\n') {
        rows.push(row)
        row = []
      }
    } else field += c
  }
  if (quoted) throw Error('Truncated permit export')
  if (field.trim() || row.length) rows.push([...row, field.trim()])
  const header = rows.shift()
  if (
    header?.join('|') !==
    'Date|Case Number|Case Type|Status|Address|Short Notes|'
  )
    throw invalidSourceRecord;
  return rows.map((fields) => {
    const [date, number, type, status, address, notes] = fields
    if (fields.length !== 7 || fields[6] || !number || !type) throw Error('Incomplete Indy row')
    return { number, status, type, date: iso(date), address, notes }
  })
}

// The export includes licenses, temporary applications, reviews and enforcement.
// Require both a permit number and a consistent, issued permit category.
function category(row) {
  if (!['Issued','Complete'].includes(row.status)) return
  const match = /^([A-Z]{3})\d{2}-\d{5}$/.exec(row.number)
  if (!match) return
  const categories = {
    ELE: [/^Electrical - /, 'Electrical'],
    HTG: [/^Heating & Cooling - /, 'MechanicalHVAC'],
    PLM: [/^Plumbing - /, 'Plumbing'],
    WRK: [/^Wrecking Permit-/, 'Demolition'],
    STR: [/^Structural - /, 'GeneralBuilding'],
    ROW: [/^Right of Way Permit-(Excavation|Use)$/, 'RightOfWayPermit'],
    DRV: [/^Driveway Permit-/, 'DrivewayPermit'],
    ILP: [/^Improvement Location Permit-/, 'SiteDevelopment'],
    FLD: [/^Flood Permit-/, null],
    SGN: [/^Sign Permit-/, null],
    DRN: [/^Drainage Permit-/, null],
  }
  const rule = categories[match[1]]
  if (rule && rule[0].test(row.type)) return rule[1]
}
const clean = s => String(s ?? '').trim().replace(/\s+/g,' ')
const suffixes = {ST:'St',AV:'Ave',AVE:'Ave',RD:'Rd',PL:'Pl',DR:'Dr',BL:'Blvd',BLVD:'Blvd',LN:'Ln',CT:'Ct',WA:'Way',WAY:'Way',
  CX:'Xing',XING:'Xing',CROSSING:'Xing',CI:'Cir',CIR:'Cir',PW:'Pkwy',PKWY:'Pkwy',TE:'Ter',TER:'Ter',TERRACE:'Ter',TR:'Trl',TRL:'Trl',TRAIL:'Trl',
  HWY:'Hwy',PI:'Pike',PIKE:'Pike',RU:'Run',RN:'Run',RUN:'Run',PA:'Pass',PASS:'Pass',TC:'Trce',TRACE:'Trce',PH:'Path',PATH:'Path',PT:'Pt',POINT:'Pt',PZ:'Plz',PLAZA:'Plz',
  SQ:'Sq',RO:'Row',ROW:'Row',CV:'Cv',COVE:'Cv',BN:'Bnd',BEND:'Bnd',OL:'Oval',OVAL:'Oval',AL:'Aly',ALLEY:'Aly',ISLE:'Isle'};
const streetPattern = new RegExp("^(?:([1-9]\\d*[A-Z]?(?: 1/2)?) )?(?:(N|S|E|W|NE|NW|SE|SW) )?([A-Z0-9 .'\\-]+?)(?: ("+Object.keys(suffixes).join('|')+
  "))?(?: (N|S|E|W|NE|NW|SE|SW))?(?: (?:APT |SUITE |STE |UNIT |# ?)([A-Z0-9-]+))?$");

// City and ZIP may be blank. A street without a known suffix
// keeps its printed name, but then it needs a house number and a real word.
function address(street,city,state,zip) {
  // The county marks some streets with a bare *, ?, +, ~ or #, and writes
  // "North Dr" as ND or NDR and "East Ln" as ELN.
  const line = clean(clean(street).toUpperCase().replace(/[*?+~]|#(?= [A-Z]{2,}$)/g,' ')).replace(/\bU S (?=\d|H)/,'US ')
    .replace(/(?<=[A-Z]{2} |\d ?(?:ST|ND|RD|TH) )([NSEW])(?:DR?|(LN))$/,(_,turn,lane)=>turn+' '+(lane||'DR'));
  const m = streetPattern.exec(line);
  const z = /^(?!00000)(\d{5})(?:-(?!0000)(\d{4}))?/.exec(zip);
  const unknown = /\b(?:UNKNOWN|TBD|UNASSIGNED|NONE|NULL|NA|VACANT|REDACTED|EXEMPT|UNAVAILABLE|NO ADDRESS|COMMON (?:AREA|PROPERTY)|UNIT|APT|STE(?! MARIE)|SUITE)\b|^OF\b|^0+$/i;
  if (!m || !/^[A-Z]{2}$/.test(state) || (!m[4] && (!m[1] || !/[A-Z]{2}/.test(m[3]))) ||
      [m[3],city,m[6]].some(v=>v && unknown.test(v))) throw Error('Missing or ambiguous address');
  // "FALL CREEK PKWY N DR": the direction belongs after the name.
  const [,name,turn] = /^(.+) ([NSEW])$/.exec(m[3]) || [,m[3]];
  if (turn && m[5]) throw Error('Missing or ambiguous address');
  const town = clean(city).toUpperCase();
  return {
    country_code:'US',state_code:state,city_name:/^[A-Z .'-]+$/.test(town)?town:null,postal_code:z?z[1]:null,plus_four_postal_code:z&&z[2]||null,
    street_number:m[1]||null,street_pre_directional_text:m[2]||null,street_name:name,
    street_suffix_type:suffixes[m[4]]||null,street_post_directional_text:m[5]||turn||null,
    unit_identifier:m[6]||null,route_number:null
  };
}
// "STREET[, SUITE 200], CITY IN 46201[ UNITED STATES]". The unit may lack its number.
function site(value) {
  const m = /^(.+?)(?:, (?:UNIT|APT|STE|SUITE|#) ?([A-Z0-9-]+)?)?, ([A-Z .'-]+) IN(?: (4[67]\d{3}(?:-\d{4})?))?(?: UNITED STATES)?$/.exec(clean(value).toUpperCase())
  if (!m) throw invalidSourceRecord
  let data
  try { data = address(m[1],m[3],'IN',m[4]) } catch { throw invalidSourceRecord }
  if (m[2]) data.unit_identifier = m[2]
  return data
}
function verified(text) {
  const rows=parse(text)
  const date=rows[0]?.date
  if (!rows.length || rows.some(row=>row.date!==date) || new Set(rows.map(r=>r.number)).size!==rows.length)
    throw invalidSourceRecord;
  return rows
}
async function mapPreparedRecord({input,readCapture,writeJson,writeRelationship}) {
  const captures=input.captures.captures
  const req=captures[0]?.request
  const query=req?.multiValueQueryString
  if (captures.length!==1 || captures[0].name!=='permit' || req?.method!=='GET' ||
      req.url!==exportUrl || Object.keys(query||{}).join()!=='flag' ||
      query.flag.length!==1 || !/^\d{2,4}$/.test(query.flag[0]))
    throw invalidSourceRecord;
  const raw=await readCapture('permit')
  const rows=verified(raw)
  const row=rows.find(item=>item.number===input.captures.request_identifier)
  if (!row || category(row)===undefined) throw invalidSourceRecord;
  const link=(type,from,to)=>writeRelationship({type,from,to,name:'relationship_'+from+'_'+to})
  const source='source_http_request_permit'
  await writeJson(source,req)
  await link('source_http_request_has_source_document',source,input.capture_documents.permit)
  for (const [name,data] of Object.entries({
    normalized_address:site(row.address),
    property_improvement:{
      permit_number:row.number,improvement_type:category(row),
      improvement_status:row.status==='Issued'?'Permitted':'Completed',
      completion_date:null,contractor_type:null
    },
    // The export labels this only as Date. It is not a dated issuance or completion event.
    file:{name:'Indianapolis permit cases '+row.date+' — '+row.number,document_type:'BuildingPermit'}
  })) {
    await writeJson(name,data)
    await link(name+'_has_source_http_request',name,source)
  }
  await link('property_improvement_has_address','property_improvement','normalized_address')
  await link('property_improvement_has_file','property_improvement','file')
}

const invalidSourceRecord = Symbol("invalidSourceRecord")


export async function handler(context) {
  const archive = context.input?.captures
  if (!Array.isArray(archive?.captures)) return context.block('UNSUPPORTED_CAPTURE_FORMAT')
  if (!archive.captures.length) return context.reject('MISSING_CAPTURE')
  if (archive.captures.some(c => !c?.name || !c.request) ||
      new Set(archive.captures.map(c => c.name)).size !== archive.captures.length) {
    return context.reject('INVALID_CAPTURE_METADATA')
  }
  const input = context.input

  // Validate the complete record before any host writes. Host failures propagate.
  const pending = []
  try {
    await mapPreparedRecord({
      ...context, input,
      writeJson: (...args) => { pending.push(['writeJson', args]) },
      writeRelationship: (...args) => { pending.push(['writeRelationship', args]) },
    })
  } catch (error) {
    if (error === invalidSourceRecord) return context.reject('INVALID_SOURCE_EVIDENCE')
    throw error
  }
  for (const [method, args] of pending) await context[method](...args)
}
