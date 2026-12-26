// Marion County's file for the state. The assessor's own page of a parcel, when we have it, is
// published instead: it has every tax year.
const url = 'https://gateway.ifionline.org/public/download.aspx';
// The public choices on the download page. The saved request also has the page's form state.
const request = {method:'POST',url,headers:{'content-type':'application/x-www-form-urlencoded'},body:'ctl00%24ContentPlaceHolder1%24DropDownList1=3&ctl00%24ContentPlaceHolder1%24DropDownList2=2025&ctl00%24ContentPlaceHolder1%24DropDownList3=49&ctl00%24ContentPlaceHolder1%24button2=Download'};
const fields = ['parcel','local_parcel','type','street','city','zip','land','improvements','total','gross','due'];

const clean = s => String(s ?? '').trim().replace(/\s+/g,' ');

const suffixes = {ST:'St',AV:'Ave',AVE:'Ave',RD:'Rd',PL:'Pl',DR:'Dr',BL:'Blvd',BLVD:'Blvd',LN:'Ln',CT:'Ct',WA:'Way',WAY:'Way',
  CX:'Xing',XING:'Xing',CROSSING:'Xing',CI:'Cir',CIR:'Cir',PW:'Pkwy',PKWY:'Pkwy',TE:'Ter',TER:'Ter',TERRACE:'Ter',TR:'Trl',TRL:'Trl',TRAIL:'Trl',
  HWY:'Hwy',PI:'Pike',PIKE:'Pike',RU:'Run',RN:'Run',RUN:'Run',PA:'Pass',PASS:'Pass',TC:'Trce',TRACE:'Trce',PH:'Path',PATH:'Path',PT:'Pt',POINT:'Pt',PZ:'Plz',PLAZA:'Plz',
  SQ:'Sq',RO:'Row',ROW:'Row',CV:'Cv',COVE:'Cv',BN:'Bnd',BEND:'Bnd',OL:'Oval',OVAL:'Oval',AL:'Aly',ALLEY:'Aly',ISLE:'Isle'};
const streetPattern = new RegExp("^(?:([1-9]\\d*[A-Z]?(?: 1/2)?) )?(?:(N|S|E|W|NE|NW|SE|SW) )?([A-Z0-9 .'\\-]+?)(?: ("+Object.keys(suffixes).join('|')+
  "))?(?: (N|S|E|W|NE|NW|SE|SW))?(?: (?:APT |SUITE |STE |UNIT |# ?)([A-Z0-9-]+))?$");

// City and ZIP may be blank or a placeholder. A street without a known suffix
// keeps its printed name, but then it needs a house number and a real word.
function address(street,city,state,zip) {
  // The county marks some streets with a bare *, ?, +, ~, @ or #, and writes
  // "North Dr" as ND or NDR and "East Ln" as ELN.
  const line = clean(clean(street).toUpperCase().replace(/[*?+~@]|#(?= [A-Z]{2,}$)/g,' ')).replace(/\bU S (?=\d|H)/,'US ')
    .replace(/(?<=[A-Z]{2} |\d ?(?:ST|ND|RD|TH) )([NSEW])(?:DR?|(LN))$/,(_,turn,lane)=>turn+' '+(lane||'DR'));
  const m = streetPattern.exec(line);
  const z = /^(?!00000|99999)(\d{5})(?:-(?!0000|9999)(\d{4}))?/.exec(zip);
  const unknown = /\b(?:UNKNOWN|TBD|UNASSIGNED|NONE|NULL|NA|VACANT|REDACTED|EXEMPT|UNAVAILABLE|NO ADDRESS|COMMON (?:AREA|PROPERTY)|UNIT|APT|STE(?! MARIE)|SUITE)\b|^OF\b|^0+$/i;
  if (!m || m[3][0]==='-' || !/^[A-Z]{2}$/.test(state) || (!m[4] && (!m[1] || !/[A-Z]{2}/.test(m[3]))) ||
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

async function mapPreparedRecord({ input, readCapture, writeJson, writeRelationship }) {
  const captures = input.captures.captures, provenance = captures[0].provenance;
  if (captures.length!==1 || captures[0].name!=='bill' || captures[0].request.method!=='POST' || captures[0].request.url!==url) throw invalidSourceRecord;
  let row;
  try { row = JSON.parse(await readCapture('bill')); } catch { throw invalidSourceRecord; }
  if (!row || Object.keys(row).join()!==fields.join() || fields.some(k=>typeof row[k]!=='string') ||
      !/^49\d{16}$/.test(row.parcel)|| row.type!=='R' ||
      [row.land,row.improvements,row.total,row.gross].some(v=>!/^\d{12}$/.test(v)) || !/^\d{14}$/.test(row.due) ||
      +row.land + +row.improvements!==+row.total || +row.gross!==+row.total) throw invalidSourceRecord;
  const id = row.parcel.replace(/^(..)(..)(..)(...)(...)(...)(...)$/,'$1-$2-$3-$4-$5.$6-$7');
  if (id!==input.parcel?.parcel_identifier || id!==input.captures.request_identifier || provenance?.source_id!=='gateway_tax' ||
      provenance.member!=='TAXDATA_MARION_49_2025p2026.txt' || provenance.selector!=='parcel='+row.parcel) throw invalidSourceRecord;
  // Land without a street stays out: an address is never made up.
  let site;
  try { site = address(row.street,row.city,'IN',/^4[67]/.test(row.zip)?row.zip:''); } catch { throw invalidSourceRecord; }

  const source = 'source_http_request_bill';
  const link = (type,from,to) => writeRelationship({ type, from, to, name:'relationship_'+from+'_'+to });
  async function add(type,data,key=type) {
    await writeJson(key,data);
    await link(type+'_has_source_http_request',key,source);
    return key;
  }
  await writeJson(source,request);
  await link('source_http_request_has_source_document',source,input.capture_documents.bill);
  await add('normalized_address',{...site,county_name:'Marion'});

  const improved = +row.improvements>0;
  await add('property',{parcel_identifier:id,property_type:improved?'Building':'LandParcel',property_legal_description_text:null,
    property_structure_built_year:null,...(improved?{build_status:'Improved'}:{})});
  await link('property_has_address','property','normalized_address');
  await add('location',{township:null,range:null,section:null,block:null,lot:null}); // the group requires one
  await link('property_has_location','property','location');
  await add('file',{name:'Marion County tax billing file, assessment year 2025, payable 2026',original_url:url});
  await link('property_has_file','property','file');
  // The net value in the file differs from the assessor's page, so it and the deductions stay out.
  await add('tax',{tax_year:2025,property_land_amount:+row.land,property_building_amount:+row.improvements,
    property_assessed_value_amount:+row.total,yearly_tax_amount:row.due/100,monthly_tax_amount:null,period_start_date:null,period_end_date:null});
  await link('property_has_tax','property','tax');
  await link('tax_has_file','tax','file');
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
