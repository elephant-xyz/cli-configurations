// Marion County's file for the state. The assessor's own page of a parcel, when we have it, is
// published instead: it has the building, the sales and every tax year.
const url = 'https://gateway.ifionline.org/public/download.aspx';
// The public choices on the download page. The saved request also has the page's form state.
const request = {method:'POST',url,headers:{'content-type':'application/x-www-form-urlencoded'},body:'ctl00%24ContentPlaceHolder1%24DropDownList1=5&ctl00%24ContentPlaceHolder1%24DropDownList2=2025&ctl00%24ContentPlaceHolder1%24DropDownList3=49&ctl00%24ContentPlaceHolder1%24button2=Download'};
const fields = ['parcel','local_parcel','street','city','zip','property_class','owner','owner_street','owner_city','owner_state','owner_zip',
  'owner_country','transferred','land','improvements','total','acreage','legal','current_land','current_improvements','current_total'];

const clean = s => String(s ?? '').trim().replace(/\s+/g,' ');

const suffixes = {ST:'St',AV:'Ave',AVE:'Ave',RD:'Rd',PL:'Pl',DR:'Dr',BL:'Blvd',BLVD:'Blvd',LN:'Ln',CT:'Ct',WA:'Way',WAY:'Way',
  CX:'Xing',XING:'Xing',CROSSING:'Xing',CI:'Cir',CIR:'Cir',PW:'Pkwy',PKWY:'Pkwy',TE:'Ter',TER:'Ter',TERRACE:'Ter',TR:'Trl',TRL:'Trl',TRAIL:'Trl',
  HWY:'Hwy',PI:'Pike',PIKE:'Pike',RU:'Run',RN:'Run',RUN:'Run',PA:'Pass',PASS:'Pass',TC:'Trce',TRACE:'Trce',PH:'Path',PATH:'Path',PT:'Pt',POINT:'Pt',PZ:'Plz',PLAZA:'Plz',
  SQ:'Sq',RO:'Row',ROW:'Row',CV:'Cv',COVE:'Cv',BN:'Bnd',BEND:'Bnd',OL:'Oval',OVAL:'Oval',AL:'Aly',ALLEY:'Aly',ISLE:'Isle'};
const streetPattern = new RegExp("^(?:([1-9]\\d*[A-Z]?(?: 1/2)?) )?(?:(N|S|E|W|NE|NW|SE|SW) )?([A-Z0-9 .'\\-]+?)(?: ("+Object.keys(suffixes).join('|')+
  "))?(?: (N|S|E|W|NE|NW|SE|SW))?(?: (?:APT |SUITE |STE |UNIT |# ?)([A-Z0-9-]+))?$");

// City and ZIP may be blank or a placeholder. A street without a known suffix
// keeps its printed name, but then it needs a house number and a real word.
// Common land, railroads and places on the county's grid have no street: it stays empty.
function address(street,city,state,zip) {
  // The county marks some streets with a bare *, ?, +, ~, @ or #, and writes
  // "North Dr" as ND or NDR and "East Ln" as ELN.
  const line = clean(clean(street).toUpperCase().replace(/[*?+~@]|#(?= [A-Z]{2,}$)/g,' ')).replace(/\bU S (?=\d|H)/,'US ')
    .replace(/(?<=[A-Z]{2} |\d ?(?:ST|ND|RD|TH) )([NSEW])(?:DR?|(LN))$/,(_,turn,lane)=>turn+' '+(lane||'DR'))
    .replace(/ # ([A-Z]) DR$/,' DR # $1');
  const m = streetPattern.exec(line);
  const z = /^(?!00000|99999)(\d{5})(?:-(?!0000|9999)(\d{4}))?/.exec(zip);
  const unknown = /\b(?:UNKNOWN|TBD|UNASSIGNED|NONE|NULL|NA|VACANT|REDACTED|EXEMPT|UNAVAILABLE|NO ADDRESS|COMMON (?:AREA|PROPERTY)|UNIT|APT|STE(?! MARIE)|SUITE)\b|^OF\b|^0+$/i;
  // "FALL CREEK PKWY N DR": the direction belongs after the name.
  const [,name,turn] = /^(.+) ([NSEW])$/.exec(m?.[3]) || [,m?.[3]];
  const land = m && unknown.test(m[3]);
  const named = m && !land && m[3][0]!=='-' && (m[4] || (m[1] && /[A-Z]{2}/.test(m[3]))) && !(turn && m[5]);
  const town = clean(city).toUpperCase();
  return {
    country_code:'US',state_code:state,city_name:/^[A-Z .'-]+$/.test(town) && !unknown.test(town)?town:null,postal_code:z?z[1]:null,plus_four_postal_code:z&&z[2]||null,
    street_number:(named || land) && m[1] || null,street_pre_directional_text:named && m[2] || null,street_name:named ? name : null,
    street_suffix_type:named && suffixes[m[4]] || null,street_post_directional_text:named && (m[5] || turn) || null,
    unit_identifier:named && m[6] && !unknown.test(m[6]) ? m[6] : null,route_number:null
  };
}

// Words that no person's name has here. A missing person is better than a false one.
const notPerson =
  /\b(?:AND|OR|AS|OF|TRUST|(?:CO)?TRUSTEES?|TRS?|ESTATE|LIFE|ETAL|(?:IR)?REVOCABLE|FAMILY|AKA|FBO|CLUB|TOWN(?:SHIP)?|TWP|INDPLS|INDIANAPOLIS|INDIANA|BALTIMORE|CEMET[AE]RY|WARDENS|AMENDED|RESTATED|HUSBAND|WIFE|COUNTY|CITY|STATES?|AUTHORITY|DEPARTMENT|DEPT|DIVISION|DISTRICT|COMMISSION|BOARD|SCHOOLS?|HOUSING|WATER|FEDERAL|NATIONAL|INTERNATIONAL|ASSOC|ASSN|ASSOCIATION|MORTGAGE|MTG|SAVINGS|LOAN|CREDIT|FUND|CORPORATION|CORP|COMPANY|CO|LLC|LLP|LP|INC|LTD|INCORPORATED|BANK|FSB|LEAS(?:E|ING)|HOMES|PROPERT(?:Y|IES)|REALTY|INVEST(?:MENTS?|ORS)|HOLDINGS|PARTNERS(?:HIP)?|GROUP|VENTURES?|ENTERPRISES|DEVELOP(?:MENT|ERS)|BUILDERS|CONSTRUCTION|SERVICES?|SOLUTIONS|CHURCH|MINISTRIES|FOUNDATION|UNIVERSITY|COLLEGE|HOSPITAL|CENTER|ONE|TWO|THREE|FOUR|FIVE|SIX|PC|DBA|REVOC|LIV|CT|JT|DC|MRS|NKA|JOINT|JTRS|JTWR?O?S|TENT?ANTS?|TRTS|NOT|THEIR|SUCCESSORS|PERCENT|PRESERVATION|KEYSTONE|KIWANIS|BUDDHIST)\b|, JR$|^NO, NA$|& SONS?$/i;

// The complete name of one company ends with its legal form. "ACME LLC FBO", "ACME LLC S", "ACME LLC AND BOLT LLC"
// and "CHURCH, NEW ACME INC" are cut, joined or turned around.
const form = '(?:LLC|INC|INCORPORATED|CORPORATION|CORP|LTD|LLP|LP)\\.?';
const oneCompany = new RegExp(`^(?!${form} |OF )(?!.*\\b(?:TRUSTEE|CUSTODIAN|C?FBO|DBA|[AF]KA|HEIRS)\\b)(?!.*\\b${form} (?!(?:${form}|CO|COMPANY|PARTNERSHIP)(?: |$)))[^,/:%]+(?:,? ?\\b${form}){1,2}(?: (?:CO|COMPANY|PARTNERSHIP))?$|^[^,/]+ DEPARTMENT$|^SECRETARY OF .+ DEVELOPMENT$`);

// Decide what the whole owner is before splitting it at "&": the parts of
// "Dept of Parks & Recreation" look like the names of two people.
function owners(text) {
  const owner=text.replace(/\s*(?:%|\bATTN\b).*$/,'').replace(/[, ]+(?:H ?& ?W|W ?& ?H)$|[, ]+$/,''); // husband and wife
  if (oneCompany.test(owner)) return {company:owner,people:[]};
  const parts = owner.split(/\s*&\s*,?\s*/), last = parts[0].split(',')[0], people = [];
  if (notPerson.test(owner) || !parts[0].includes(',')) return {people};
  const title = s => s.replace(/['-]+$/,'').toLowerCase().replace(/\b[a-z]/g,c=>c.toUpperCase());
  for (const [index,s] of parts.entries()) {
    if (/-(?: |,|$)/.test(s)) continue; // cut inside a name
    const name = /^([A-Z'-]+), ([A-Z'-]+)(?: ([A-Z]+))?$/.exec(s) ||
      (index && /^([A-Z'-]+), ([A-Z'-]+)(?: ([A-Z]))?$/.exec(last+', '+s));
    const separate = index && /^([A-Z'-]+) ([A-Z]+) (?!(?:JR|SR|I+|IV)$)([A-Z'-]{2,})$/.exec(s);
    if (!name && !separate) continue;
    const [,surname,first,last2] = name || ['',separate[3],separate[1],separate[2]];
    const suffix = {JR:'Jr.',SR:'Sr.',II:'II',III:'III',IV:'IV'}[last2] || null, middle = suffix ? null : last2;
    people.push({birth_date:null,first_name:title(first),last_name:title(surname),middle_name:middle?title(middle):null,
      prefix_name:null,suffix_name:suffix,us_citizenship_status:null,veteran_status:null});
  }
  return {people};
}

async function mapPreparedRecord({ input, readCapture, writeJson, writeRelationship, map }) {
  const captures = input.captures.captures, provenance = captures[0].provenance;
  if (captures.length!==1 || captures[0].name!=='parcel' || captures[0].request.method!=='POST' || captures[0].request.url!==url) throw invalidSourceRecord;
  let row;
  try { row = JSON.parse(await readCapture('parcel')); } catch { throw invalidSourceRecord; }
  if (!row || Object.keys(row).join()!==fields.join() || fields.some(k=>typeof row[k]!=='string') ||
      !/^49\d{16}$/.test(row.parcel)) throw invalidSourceRecord;
  const id = row.parcel.replace(/^(..)(..)(..)(...)(...)(...)(...)$/,'$1-$2-$3-$4-$5.$6-$7');
  if (id!==input.parcel?.parcel_identifier || id!==input.captures.request_identifier || provenance?.source_id!=='gateway_real' ||
      provenance.member!=='RealParcel_Marion_49_2025P2026.txt' || provenance.selector!=='parcel='+row.parcel) throw invalidSourceRecord;
  const site = address(row.street,row.city,'IN',/^4[67]/.test(row.zip)?row.zip:'');

  const source = 'source_http_request_parcel';
  const link = (type,from,to) => writeRelationship({ type, from, to, name:'relationship_'+from+'_'+to });
  // Write an entity, cite the file, and attribute each written field to the row keys it came from.
  async function add(type,data,key=type,from={}) {
    await writeJson(key,data);
    await link(type+'_has_source_http_request',key,source);
    for (const [field,keys] of Object.entries(from))
      if (data[field]!=null) for (const k of keys) map('parcel',[k],{entity:key,field,class:type});
    return key;
  }
  // The fields of an address and the row keys behind them.
  const addressFrom = (street,city,zip,state) => ({city_name:[city],postal_code:[zip],plus_four_postal_code:[zip],
    street_number:[street],street_pre_directional_text:[street],street_name:[street],street_suffix_type:[street],
    street_post_directional_text:[street],unit_identifier:[street],...(state?{state_code:[state]}:{})});
  await writeJson(source,request);
  await link('source_http_request_has_source_document',source,input.capture_documents.parcel);
  await add('normalized_address',{...site,county_name:'Marion'},undefined,addressFrom('street','city','zip'));

  const use = row.property_class, legal = clean(row.legal.replace(/\x92/g,"'")), improved = +row.improvements>0;
  const vacant = !improved && /^(?:100|300|400|50\d)$/.test(use);
  // Exempt land can have a building without a value. The file does not tell, so no build status there.
  const property = {parcel_identifier:id,property_type:improved?'Building':'LandParcel',property_legal_description_text:legal||null,
    property_structure_built_year:null,...(vacant?{build_status:'VacantLand'}:improved?{build_status:'Improved'}:{}),
    property_usage_type:improved && ['510','511'].includes(use) ? 'Residential' : {1:'Agricultural',3:'Industrial',4:'Commercial'}[use[0]] ?? null};
  await add('property',property,undefined,{parcel_identifier:['parcel'],property_type:['improvements'],property_legal_description_text:['legal'],
    build_status:['improvements','property_class'],property_usage_type:['improvements','property_class']});
  await link('property_has_address','property','normalized_address');
  await add('parcel',{parcel_identifier:id},undefined,{parcel_identifier:['parcel']});
  await link('property_has_parcel','property','parcel');
  await add('file',{name:'Marion County real property file of August 14, 2025, assessment year 2025',original_url:url});
  await link('property_has_file','property','file');
  const lotNumber = /\bL(?:OT)?\s*(\d+[A-Z]?)$/i.exec(legal) || /\bLOTS\s+([0-9 ,&]+)$/i.exec(legal);
  const location = {township:null,range:null,section:null,block:null,lot:lotNumber?.[1]||null};
  // Without a lot the location holds nothing from the file, so it does not cite it.
  if (location.lot) await add('location',location,undefined,{lot:['legal']});
  else await writeJson('location',location);
  await link('property_has_location','property','location');
  // A parcel lies in one section of 640 acres. Some rows state thousands.
  const acreage = /^\d{12}$/.test(row.acreage) ? row.acreage/10000 : 0;
  if (acreage>0 && acreage<=640) {
    await add('lot',{lot_type:acreage>0.25?'GreaterThanOneQuarterAcre':'LessThanOrEqualToOneQuarterAcre',lot_size_acre:acreage,
      lot_length_feet:null,lot_width_feet:null,lot_area_sqft:null,landscaping_features:null,view:null,fencing_type:null,fence_height:null,
      fence_length:null,driveway_material:null,driveway_condition:null,lot_condition_issues:null},undefined,{lot_type:['acreage'],lot_size_acre:['acreage']});
    await link('property_has_lot','property','lot');
  }
  // The county wrote the file on 2025-08-14. A day in 1900 is a placeholder.
  const day = row.transferred.replace(/^(\d\d)\/(\d\d)\/(\d{4})$/,'$3-$1-$2');
  if (day>'1901' && day<='2025-08-14' && !Number.isNaN(Date.parse(day)) && new Date(day).toISOString().slice(0,10)===day) {
    await add('sales_history',{ownership_transfer_date:day},undefined,{ownership_transfer_date:['transferred']});
    await link('property_has_sales_history','property','sales_history');
  }
  // The file has only the first line of the owner. The lines behind "&" can say that these people are trustees.
  const owner = clean(row.owner).toUpperCase(), cut = /&(?: [A-Z])?$|\b(?:OF|AND|THE|FOR)$/.test(owner);
  const {company,people} = cut ? {people:[]} : owners(owner);
  let mailing;
  if ((company || people.length) && /^(?:USA?)?$/.test(row.owner_country)) {
    mailing = address(row.owner_street,row.owner_city,row.owner_state,row.owner_zip);
    if (!mailing.street_number || !mailing.street_suffix_type || !mailing.city_name || !/^[A-Z]{2}$/.test(row.owner_state)) mailing = undefined; // not a street address
  }
  if (mailing) await add('normalized_address',mailing,'normalized_address_mailing',addressFrom('owner_street','owner_city','owner_zip','owner_state'));
  for (const [type,data,key] of [...(company?[['company',{name:company,sunbiz_document_number:null},'company']]:[]),
      ...people.map((person,i)=>['person',person,'person_'+(i+1)])]) {
    await add(type,data,key,type==='company'?{name:['owner']}:{first_name:['owner'],last_name:['owner'],middle_name:['owner'],suffix_name:['owner']});
    await link(type+'_has_property',key,'property');
    if (mailing) await link(type+'_has_mailing_address',key,'normalized_address_mailing');
  }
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
      map: (...args) => { pending.push(['map', args]) },
    })
  } catch (error) {
    if (error === invalidSourceRecord) return context.reject('INVALID_SOURCE_EVIDENCE')
    throw error
  }
  for (const [method, args] of pending) await context[method](...args)
}
