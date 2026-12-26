// The assessor emits text PDFs with direct-length zlib page streams. Decode
// those streams only, skipping JPEGs, drawing images and embedded fonts.
// The transform runtime has no node:zlib. RFC 1950/1951 decoder with bounds.
function inflate(bytes) {
  if (bytes[0] !== 120 || bytes[1] & 32 || (bytes[0] * 256 + bytes[1]) % 31) throw Error('Bad zlib header');
  let pos = 16;
  function bits(n) {
    if (pos + n > (bytes.length - 4) * 8) throw Error('Truncated page');
    const i = pos >> 3, offset = pos & 7;
    pos += n;
    return ((bytes[i] | bytes[i+1] << 8 | bytes[i+2] << 16) >>> offset) & ((1 << n) - 1);
  }
  function tree(lengths) {
    const codes = [];
    let code = 0;
    for (let len = 1; len <= 15; len++) {
      const table = [];
      lengths.forEach((v,i) => { if (v === len) table[code++] = i; });
      codes[len] = table;
      code *= 2;
    }
    return () => {
      let n = 0;
      for (let i = 1; i <= 15; i++) {
        n = n * 2 + bits(1);
        if (codes[i][n] !== undefined) return codes[i][n];
      }
      throw Error('Invalid PDF Huffman code');
    };
  }
  const out = [];
  function append(c) {
    if (out.length >= 2000000 || c === undefined) throw Error('Invalid or oversized assessor page');
    out.push(c);
  }
  let final;
  do {
    final = bits(1);
    const type = bits(2);
    if (type === 3) throw Error('Reserved block type');
    if (!type) {
      pos = (pos + 7) & ~7;
      let n = bits(16);
      if (bits(16) !== 65535 - n) throw Error('Stored block length');
      while (n--) append(bits(8));
      continue;
    }
    let literal, distance;
    if (type === 1) {
      literal = tree(Array.from({length:288}, (_,i) => i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8));
      distance = tree(Array(32).fill(5));
    } else {
      const nl = bits(5) + 257, nd = bits(5) + 1, nc = bits(4) + 4;
      const sizes = [];
      for (const i of [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15].slice(0,nc)) sizes[i] = bits(3);
      const symbol = tree(sizes), lengths = [];
      while (lengths.length < nl + nd) {
        const k = symbol();
        if (k < 16) lengths.push(k);
        else {
          const n = k === 16 ? 3 + bits(2) : k === 17 ? 3 + bits(3) : 11 + bits(7);
          for (let i = 0; i < n; i++) lengths.push(k === 16 ? lengths[lengths.length-1] : 0);
        }
      }
      literal = tree(lengths.slice(0,nl));
      distance = tree(lengths.slice(nl));
    }
    for (;;) {
      const k = literal();
      if (k === 256) break;
      if (k < 256) { append(k); continue; }
      if (k > 285) throw Error('Invalid length');
      const size = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258][k-257]
        + bits(k === 285 ? 0 : Math.max(0, ((k-257) >> 2) - 1));
      const d = distance(), extra = (d >> 1) - 1;
      const back = d < 4 ? d + 1 : 1 + ((2 + (d & 1)) << extra) + bits(extra);
      for (let i = 0; i < size; i++) append(out[out.length - back]);
    }
  } while (!final);
  let a = 1, b = 0;
  for (const c of out) { a = (a+c)%65521; b = (b+a)%65521; }
  if (bytes.slice(-4).reduce((n,c) => n*256+c,0) !== b*65536+a) throw Error('Page checksum failed');
  return binary(out);
}

function binary(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 4096) s += String.fromCharCode(...bytes.slice(i,i+4096));
  return s;
}

function pages(bytes) {
  const pdf = binary(bytes), result = [];
  // The desktop report uses a tiny recurring JPEG for a checked option.
  // Object numbers change by report. Match the image itself and ignore
  // unknown artwork, rather than interpreting every printed legend as true.
  const marked = new Set();
  for (const m of pdf.matchAll(/(\d+) 0 obj\s*<<[^>]*\/Subtype \/Image[^>]*\/Width 59 \/Height 59 \/Length (\d+) >>\s*stream\r?\n/g)) {
    let hash = 2166136261;
    for (const byte of bytes.slice(m.index+m[0].length,m.index+m[0].length+(+m[2]))) hash = Math.imul(hash ^ byte,16777619);
    if ((hash>>>0)===0xc73da549) marked.add(m[1]);
  }
  const streams = /<<\s*\/Length\s+(\d+)\s*\/Filter\s*\/FlateDecode\s*>>\s*stream\r?\n/g;
  for (const m of pdf.matchAll(streams)) {
    const start = m.index + m[0].length;
    const text = inflate(bytes.slice(start, start + Number(m[1])));
    if (+m[1] < 130 && /^\s*(?:q\s*$|Q)/.test(text)) continue; // header/footer wrappers
    const cells = [];
    for (const t of text.matchAll(/(?:([\d.]+) ([\d.]+) Td )?\(((?:\\.|[^\\()])*)\)\s*Tj/g)) {
      const value = t[3].replace(/\\([()\\])/g, '$1').trim();
      if (value) cells.push({x:+t[1],y:+t[2],value});
    }
    cells.checked = [];
    for (const image of text.matchAll(/([\d.]+) ([\d.]+) cm \/Im(\d+) Do/g)) {
      if (marked.has(image[3])) cells.checked.push({x:+image[1],y:+image[2]});
    }
    result.push(cells);
  }
  if (!result.length || result.length !== (pdf.match(/\/Type\s*\/Page\b/g)||[]).length) throw Error('Incomplete assessor PDF');
  return result;
}

const clean = s => String(s ?? '').trim().replace(/\s+/g,' ');
const canon = s => clean(s).toUpperCase().replace(/\bAV\.?$/,'AVE').replace(/[.,\s]/g,'');
const numeric = s => Number(String(s).replace(/[$,]/g,''));

const suffixes = {ST:'St',AV:'Ave',AVE:'Ave',RD:'Rd',PL:'Pl',DR:'Dr',BL:'Blvd',BLVD:'Blvd',LN:'Ln',CT:'Ct',WA:'Way',WAY:'Way',
  CX:'Xing',XING:'Xing',CROSSING:'Xing',CI:'Cir',CIR:'Cir',PW:'Pkwy',PKWY:'Pkwy',TE:'Ter',TER:'Ter',TERRACE:'Ter',TR:'Trl',TRL:'Trl',TRAIL:'Trl',
  HWY:'Hwy',PI:'Pike',PIKE:'Pike',RU:'Run',RN:'Run',RUN:'Run',PA:'Pass',PASS:'Pass',TC:'Trce',TRACE:'Trce',PH:'Path',PATH:'Path',PT:'Pt',POINT:'Pt',PZ:'Plz',PLAZA:'Plz',
  SQ:'Sq',RO:'Row',ROW:'Row',CV:'Cv',COVE:'Cv',BN:'Bnd',BEND:'Bnd',OL:'Oval',OVAL:'Oval',AL:'Aly',ALLEY:'Aly',ISLE:'Isle'};
const streetPattern = new RegExp("^(?:([1-9]\\d*[A-Z]?(?: 1/2)?) )?(?:(N|S|E|W|NE|NW|SE|SW) )?([A-Z0-9 .'\\-]+?)(?: ("+Object.keys(suffixes).join('|')+
  "))?(?: (N|S|E|W|NE|NW|SE|SW))?(?: (?:APT |SUITE |STE |UNIT |# ?)([A-Z0-9-]+))?$");

// City and ZIP may be blank on the reports. A street without a known suffix
// keeps its printed name, but then it needs a house number and a real word.
// Land without a street keeps an empty one.
function address(street,city,state,zip) {
  // The county marks some streets with a bare *, ?, +, ~ or #, and writes
  // "North Dr" as ND or NDR and "East Ln" as ELN.
  const line = clean(clean(street).toUpperCase().replace(/[*?+~]|#(?= [A-Z]{2,}$)/g,' ')).replace(/\bU S (?=\d|H)/,'US ')
    .replace(/(?<=[A-Z]{2} |\d ?(?:ST|ND|RD|TH) )([NSEW])(?:DR?|(LN))$/,(_,turn,lane)=>turn+' '+(lane||'DR'));
  const m = streetPattern.exec(line);
  const z = /^(?!00000)(\d{5})(?:-(?!0000)(\d{4}))?/.exec(zip);
  const unknown = /\b(?:UNKNOWN|TBD|UNASSIGNED|NONE|NULL|NA|VACANT|REDACTED|EXEMPT|UNAVAILABLE|NO ADDRESS|COMMON (?:AREA|PROPERTY)|UNIT|APT|STE(?! MARIE)|SUITE)\b|^OF\b|^0+$/i;
  // "FALL CREEK PKWY N DR": the direction belongs after the name.
  const [,name,turn] = /^(.+) ([NSEW])$/.exec(m?.[3]) || [,m?.[3]];
  const land = m && unknown.test(m[3]);
  const named = m && !land && (m[4] || (m[1] && /[A-Z]{2}/.test(m[3]))) && !(turn && m[5]);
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
  /\b(?:AND|OR|AS|OF|TRUST|(?:CO)?TRUSTEES?|TRS?|ESTATE|LIFE|ETAL|(?:IR)?REVOCABLE|FAMILY|AKA|FBO|CLUB|TOWN(?:SHIP)?|TWP|INDPLS|INDIANAPOLIS|INDIANA|BALTIMORE|CEMET[AE]RY|WARDENS|AMENDED|RESTATED|HUSBAND|WIFE|COUNTY|CITY|STATES?|AUTHORITY|DEPARTMENT|DEPT|DIVISION|DISTRICT|COMMISSION|BOARD|SCHOOLS?|HOUSING|WATER|FEDERAL|NATIONAL|INTERNATIONAL|ASSOC|ASSN|ASSOCIATION|MORTGAGE|MTG|SAVINGS|LOAN|CREDIT|FUND|CORPORATION|CORP|COMPANY|CO|LLC|LLP|LP|INC|LTD|INCORPORATED|BANK|FSB|LEAS(?:E|ING)|HOMES|PROPERT(?:Y|IES)|REALTY|INVEST(?:MENTS?|ORS)|HOLDINGS|PARTNERS(?:HIP)?|GROUP|VENTURES?|ENTERPRISES|DEVELOP(?:MENT|ERS)|BUILDERS|CONSTRUCTION|SERVICES?|SOLUTIONS|CHURCH|MINISTRIES|FOUNDATION|UNIVERSITY|COLLEGE|HOSPITAL|CENTER|ONE|TWO|THREE|FOUR|FIVE|SIX)\b/i;

// Decide what the whole owner is before splitting it at "&": the parts of
// "Dept of Parks & Recreation" look like the names of two people.
function owners(text) {
  const owner=text.replace(/\s*(?:%|\bATTN\b).*$/,'').replace(/[, ]+$/,'');
  if (/\b(LLC|INC|CORPORATION|LTD|DEPARTMENT)\b|^SECRETARY OF /i.test(owner) &&
      !/\b(?:LLC|INC|CORPORATION|LTD|INT)\b.*&|^[A-Z'-]+, [A-Z'-]+(?: [A-Z]+)? &/i.test(owner)) return {company:owner,people:[]}; // one company only
  const parts = owner.split(/\s*&\s*,?\s*/), last = parts[0].split(',')[0], people = [];
  if (notPerson.test(owner) || !parts[0].includes(',')) return {people};
  const title = s => s.replace(/['-]+$/,'').toLowerCase().replace(/\b[a-z]/g,c=>c.toUpperCase());
  for (const [index,s] of parts.entries()) {
    const name = /^([A-Z'-]+), ([A-Z'-]+)(?: ([A-Z]+))?$/.exec(s) ||
      (index && /^([A-Z'-]+), ([A-Z'-]+)(?: ([A-Z]))?$/.exec(last+', '+s));
    const separate = index && /^([A-Z'-]+) ([A-Z]+) (?!(?:JR|SR|I+|IV)$)([A-Z'-]+)$/.exec(s);
    if (!name && !separate) continue;
    const [,surname,first,last2] = name || ['',separate[3],separate[1],separate[2]];
    const suffix = {JR:'Jr.',SR:'Sr.',II:'II',III:'III',IV:'IV'}[last2] || null, middle = suffix ? null : last2;
    people.push({birth_date:null,first_name:title(first),last_name:title(surname),middle_name:middle?title(middle):null,
      prefix_name:null,suffix_name:suffix,us_citizenship_status:null,veteran_status:null});
  }
  return {people};
}

async function mapPreparedRecord({ input, readCaptureBytes, writeJson, writeRelationship }) {
  const sources = {};
  const link = (type,from,to) => writeRelationship({ type, from, to, name:'relationship_'+from+'_'+to });
  for (const {name,request} of input.captures.captures) {
    if (sources[name]) throw Error('Ambiguous capture');
    sources[name] = request;
    const key = 'source_http_request_'+name;
    await writeJson(key, request);
    if (input.capture_documents?.[name]) await link('source_http_request_has_source_document',key,input.capture_documents[name]);
  }
  async function add(type,data,source='history',key=type) {
    await writeJson(key,data);
    await link(type+'_has_source_http_request',key,'source_http_request_'+source);
    return key;
  }
  if (Object.keys(sources).sort().join() !== 'history,report') throw Error('Missing or unexpected assessor report');
  const endpoint = 'https://maps.indy.gov/AssessorPropertyCards/handler/proxy.ashx';
  const service = 'https://maps.indy.gov/AssessorPropertyCards.Reports.Service/Service.svc/';
  function report(key,kind) {
    const request = sources[key];
    const args = Object.keys(request.multiValueQueryString||{});
    if (request.method !== 'GET' || request.url !== endpoint || args.length !== 1 ||
        args[0] !== service+kind+'/'+local || JSON.stringify(request.multiValueQueryString[args[0]])!=='[""]')
      throw Error('Report request differs from parcel');
    return pages(readCaptureBytes(key));
  }
  const local = Object.keys(sources.history.multiValueQueryString||{})[0]?.split('/').pop();
  if (!/^(?!0000000)\d{7}$/.test(local)) throw Error('Invalid parcel request');
  const history = report('history','TaxHistoryReport').map(page=>page.map(c=>c.value));
  const details = history[0];
  for (const page of history) {
    for (let i=0;i<page.length;i++) {
      if (page[i]!=='Tax Year:') continue;
      const start=page.indexOf('Parcel#:',i+1);
      const width=start-i-1;
      if (width<1 || width>5 || page[start+width+1]!=='Land Assessment:' ||
          page.slice(start+1,start+1+width).some(v=>v!==local)) throw Error('Foreign or incomplete tax history');
    }
  }
  function field(key,optional) {
    const cells=history.flat(), filled=cells.filter(s=>s.startsWith(key+': '));
    // The report can repeat an entry.
    const values=[...new Set(filled.length ? filled : cells.filter(s=>s===key+':'))];
    if (values.length!==1 && optional) return '';
    if (values.length!==1) throw Error('Missing or conflicting '+key);
    return clean(values[0].slice(key.length+2));
  }
  const id=field('State Parcel #'), street=field('Property Address'), city=field('City',true), zip=field('Zip',true);
  if (!/^49-\d{2}-\d{2}-\d{3}-\d{3}\.\d{3}-\d{3}$/.test(id) || field('Parcel #')!==local ||
      canon(field('Location'))!==canon(street) || field('Tax District')!==id.slice(-3)) throw invalidSourceRecord;
  const site = address(street,city,'IN',/^4[67]/.test(zip)?zip:'');
  await add('normalized_address',{...site,county_name:'Marion'});
  const info=history.flat();
  const start=info.findIndex(s=>s.startsWith('Legal Description: '));
  // A long list of charges can stand between the legal description and the section.
  const end=info.findIndex((s,i)=>i>start && (s==='Type' || /^(?:Section:|(?:Penalty - )?(?:\d\d\/\d\d )?(?:Spring|Fall) (?:Tax|SA Base:))/.test(s)));
  const legal=start<0 || end<=start || end-start>12 ? '' : clean(info.slice(start,end).join(' ').slice('Legal Description: '.length));
  // Vacant land has no year built, or keeps the year of a building that is gone.
  const use=field('Use Code'), year=Number(field('Year Built',true)), improved=numeric(field('Improvements',true))>0;
  // Two different values of the improvements prove neither a building nor vacant land.
  const certain=new Set(history.flat().filter(s=>s.startsWith('Improvements: '))).size<2;
  const vacant=certain && !improved && /^(?:100|300|400|50\d)$/.test(use);
  const land=vacant || (!improved && !year);
  const built=!land && year>=1700 && year<=Number(field('Year')) ? year : null;
  const property={parcel_identifier:id,property_type:land?'LandParcel':'Building',property_legal_description_text:legal||null,
    property_structure_built_year:built,...(vacant?{build_status:'VacantLand'}:land || !certain?{}:{build_status:'Improved'})};
  if (!land && ['510','511'].includes(use)) {
    property.number_of_units=1;
    property.property_usage_type='Residential';
  }

  const card = report('report','PropertyCard');
  const front = card[0];
  const at = (cells,y,left,right,tol=1.3) => cells.filter(c=>Math.abs(c.y-y)<tol && c.x>=left && c.x<right).sort((u,v)=>u.x-v.x).map(c=>c.value).join(' ');
  if (card.some((p,i)=>!p.some(c=>c.value==='Page '+(i+1)+' of '+card.length)))
    throw Error('Incomplete card pages');
  const drawing = cells => {
    const rest = cells.filter(s=>!/^(?:INDIANA PROPERTY RECORD CARD|Page \d+ of \d+|Report Created on .*)$/.test(s));
    return !rest.length || (rest.includes('Total Sqft.') && !rest.some(s=>/\d{7}|^49-|Parcel|Address|Dwelling|Residential|Agriculture|Commercial|Industrial/.test(s)));
  };
  const label = front.find(c=>c.value==='Property Address' && c.x<100);
  if (front.filter(c=>c.value==='Property Address' && c.x<100).length!==1 ||
      at(front,505,70,189)!==field('Tax District') || at(front,578,70,189)!=='Marion, IN' || at(front,515,70,189)!==field('Use Code') ||
      at(front,587,0,110)!==local || at(front,524,70,189)!==id ||
      // A long unit stands on the line below the street.
      ![at(front,label.y-9.8,0,189),at(front,label.y-9.8,0,189)+at(front,label.y-18.8,0,189)].some(s=>canon(s)===canon(street)) ||
      // Only a page with nothing but the rest of a drawing has no parcel number.
      card.slice(1).some(p=>(!p.some(c=>c.value===local) && !drawing(p.map(c=>c.value))) ||
        (p.some(c=>c.value==='Property Address') && !p.some(c=>canon(c.value)===canon(street))))) throw invalidSourceRecord;

  const blank = keys => Object.fromEntries(keys.split(' ').map(k=>[k,null]));
  const residential = card.filter(p=>p.some(c=>['Residential','Agriculture'].includes(c.value)) && p.some(c=>c.value==='Dwelling'));
  property.property_usage_type ??= {1:'Agricultural',3:'Industrial',4:'Commercial'}[use[0]] ?? null;
  // Read actual construction year (not effective age), area and completion.
  // The summary includes unfinished basements, so use Fin.Liv.Area for living space.
  const improvements = b => b.filter(c=>c.x>=360 && c.x<380 && c.y<=251 && /^\d{4}$/.test(c.value)).map(c=>{
    const col = (lo,hi) => at(b,c.y,lo,hi,0.2);
    const size = col(500,540), dims = /^(\d+)x(\d+)$/i.exec(size);
    return {use:col(249,300),year:+c.value,effective:+col(381,405),units:+col(560,576),size:dims ? +dims[1]*+dims[2] : numeric(size),
      material:col(313,343),complete:col(660,686)==='100'};
  });
  // Describe the dwelling that the parcel's year belongs to, if it is the only
  // one of that year. Commercial cards have a different layout and keep the
  // parcel, tax and transfer facts.
  const dwellings = residential.flatMap(page=>improvements(page).filter(r=>r.use==='Dwelling').map(house=>({page,house})));
  const same = dwellings.filter(d=>d.house.year && (!built || d.house.year===built));
  const b = !land && same.length===1 && same[0].house.size && dwellings.filter(d=>d.page===same[0].page).length===1 ? same[0].page : undefined;
  if (dwellings.length && !same.length) property.property_structure_built_year=null;
  if (residential.length>1 || dwellings.length>1) delete property.number_of_units;
  const features = [];
  const groups = {};
  function space(space_type,size_square_feet=null,extra={}) {
    const n = groups[space_type] = (groups[space_type]||0)+1;
    // Layout requires two booleans. Finished space here means habitable
    // living area. Exterior and service spaces do not add living area.
    const is_exterior = /Patio|Deck|Porch|Stoop/.test(space_type);
    const is_finished = /Bedroom|Bathroom|Family Room|Dining Room/.test(space_type);
    features.push({...blank('space_type space_type_index flooring_material_type size_square_feet has_windows window_design_type window_material_type window_treatment_type is_finished furnished paint_condition flooring_wear clutter_level visible_damage countertop_material cabinet_style fixture_finish_quality design_style natural_light_quality decor_elements pool_type pool_equipment spa_type safety_features view_type lighting_features condition_issues is_exterior pool_condition pool_surface_type pool_water_quality'),space_type,space_type_index:String(n),size_square_feet,is_exterior,is_finished,...extra});
  }
  // Commercial cards have a different layout. Retain the common parcel,
  // tax and transfer facts without treating office space as a dwelling.
  let structure = {}, utility = {}, dwelling;
  if (b) {
    const rows = improvements(b);
    const house = rows.find(r=>r.use==='Dwelling');
    property.property_structure_built_year = house.year;
    if (house.effective>=house.year && house.effective<=+field('Year')) property.property_effective_built_year=house.effective;
    if (house.complete) property.build_status = 'Improved';
    structure = blank('architectural_style_type attachment_type exterior_wall_material_primary exterior_wall_material_secondary exterior_wall_condition exterior_wall_insulation_type flooring_material_primary flooring_material_secondary subfloor_material flooring_condition interior_wall_structure_material interior_wall_surface_material_primary interior_wall_surface_material_secondary interior_wall_finish_primary interior_wall_finish_secondary interior_wall_condition roof_covering_material roof_underlayment_type roof_structure_material roof_design_type roof_condition roof_age_years gutters_material gutters_condition roof_material_type foundation_type foundation_material foundation_waterproofing foundation_condition ceiling_structure_material ceiling_surface_material ceiling_insulation_type ceiling_height_average ceiling_condition exterior_door_material interior_door_material window_frame_material window_glazing_type window_operation_type window_screen_material primary_framing_material secondary_framing_material structural_damage_indicators');
    const stories = numeric(at(b,580,91,122,2));
    if (stories>0) structure.number_of_stories = stories;
    if (house.material==='Brick') structure.exterior_wall_material_primary='Brick';
    if (house.material==='Concr' && b.some(c=>c.value==='Blk' && c.x>310 && c.y>241)) structure.exterior_wall_material_primary='Concrete Block';
    const floorRows = b.filter(c=>c.x>=125 && c.x<160 && c.y>450 && c.y<529 && /^(?:\d\.\d{2}|Basement|Attic)$/.test(c.value));
    let living = 0, unclear = false, ground;
    for (const c of floorRows) {
      const size = numeric(at(b,c.y,94,125)), printed = numeric(at(b,c.y,169,210));
      const type = c.value==='Basement' || c.value==='Attic' ? c.value : 'Floor';
      // The first floor of the list is column 1 of the floor materials.
      const first = type==='Floor' && ground===undefined;
      if (first) ground = null;
      if (!size) continue;
      // More finished area than the floor has: neither number is proven. The schema has no "not known" for a
      // finished space, so this floor stays out, and the sums with it.
      if (printed > size) { unclear = true; continue; }
      const finished = printed;
      space(type,size,finished ? {livable_area_sq_ft:finished,is_finished:finished===size} : {});
      if (first) ground = features.at(-1);
      if (finished && type!=='Basement') living+=finished;
      if (finished && c.value==='1.00') structure.finished_base_area=finished;
      if (finished && +c.value>1) structure.finished_upper_story_area=(structure.finished_upper_story_area||0)+finished;
      if (finished && type==='Basement') structure.finished_basement_area=finished;
    }
    if (unclear) delete structure.finished_upper_story_area;
    const conditioned=b.find(c=>c.x>=130 && c.x<160 && c.value.startsWith('Air Conditioning'));
    const cooled=conditioned && numeric(at(b,conditioned.y,105,130,0.3));
    const air=cooled<=house.size ? cooled : 0;
    if (living || !unclear) {
      dwelling='layout_'+(features.length+1);
      space('Building',house.size,{built_year:house.year,is_finished:living>0,
        ...(living && !unclear?{livable_area_sq_ft:living}:{}),...(air>0?{area_under_air_sq_ft:air}:{})});
    }

    for (const row of rows) {
      const type = row.use==='Swimming Pool' ? 'Pool Area' :
        /^T3 /.test(row.use) ? 'Building' : {'Main Garage':'Detached Garage','Utility Shed':'Shed','Patio-Pine-':'Patio','Lean-to':'Building','Garage':'Detached Garage'}[row.use];
      if (type && row.size && !(row.units>100)) {
        for (let i=0;i<(row.units||1);i++) space(type,row.size,{built_year:row.year,is_exterior:type==='Pool Area' || type==='Patio'});
      }

    }
    for (const c of b.filter(c=>c.x>565 && c.y>390 && /^sf\s*-/.test(c.value))) {
      const row = at(b,c.y,565,785,0.2);
      const m = /(\d+)\s*sf\s*-/.exec(row);
      const type = /^Porch- Open/i.test(row)?'Open Porch':/^Porch- Enclos/i.test(row)?'Enclosed Porch':
        /^Stoop/i.test(row)?'Stoop':/^Patio/i.test(row)?'Patio':/Deck/i.test(row)?'Deck':null;
      if (m && type) space(type,+m[1],{is_exterior:true});
    }
    for (const [label,type] of [['Bedrooms','Bedroom'],['Full Baths','Full Bathroom'],['Half Baths','Half Bathroom / Powder Room'],
        ['Family Room','Family Room'],['Formal Dining Room','Dining Room']]) {
      const c = b.find(item=>item.value===label && item.x<60);
      if (!c) continue;
      const count = +at(b,c.y,65,/Baths/.test(label)?80:104,0.2);
      if (count>0 && count<=50) for (let i=0;i<count;i++) space(type);
    }
    for (const type of ['Attached Garage','Attached Carport']) {
      const cell=b.find(c=>c.x>=130 && c.x<160 && c.value.startsWith(type));
      const area=cell && numeric(at(b,cell.y,101,130,0.3));
      if (area>0) space(type,area,{is_exterior:type==='Attached Carport'});
    }
    utility = blank('cooling_system_type heating_system_type public_utility_type sewer_type water_source_type plumbing_system_type plumbing_system_type_other_description electrical_panel_capacity electrical_wiring_type hvac_condensing_unit_present electrical_wiring_type_other_description solar_panel_type solar_panel_type_other_description smart_home_features smart_home_features_other_description hvac_unit_condition hvac_unit_issues');
    const fixtures = numeric(at(b,34,85,105,2));
    if (fixtures>0) utility.plumbing_fixture_count = fixtures;
    const tick = (page,x,y) => page.checked.some(p=>Math.abs(p.x-x)<2.5 && Math.abs(p.y-y)<3);
    if (tick(b,90,429)) structure.roof_material_type='Shingle';
    if (tick(b,199,549)) structure.foundation_type='Full Basement';
    else if ([558,567,576].some(y=>tick(b,199,y))) structure.foundation_type='Partial Basement';
    else if (tick(b,235,549)) structure.foundation_type='Crawl Space';
    else if (b.some(c=>c.value==='Crawl' && c.x>125 && numeric(at(b,c.y,94,125))>0)) structure.foundation_type='Crawl Space';
    if (tick(b,85,139)) utility.heating_system_type='Central';
    if (tick(b,85,121)) utility.heating_system_type='HeatPump';
    if (tick(b,85,95)) utility.cooling_system_type='CentralAir';
    if (tick(front,54,396)) utility.water_source_type='Public';
    if (tick(front,54,387)) utility.sewer_type='Public';
    if (ground && tick(b,62,322)) {
      ground.flooring_material_type='Carpet';
      if (stories===1) structure.flooring_material_primary='Carpet';
    }
    if (ground && tick(b,62,349)) ground.flooring_material_type='Wood';
  }

  await add('property',property);
  await link('property_has_source_http_request','property','source_http_request_report');
  await link('property_has_address','property','normalized_address');
  const lotNumber = /\bL(?:OT)?\s*(\d+[A-Z]?)$/i.exec(legal) || /\bLOTS\s+([0-9 ,&]+)$/i.exec(legal);
  await add('location',{township:field('Township',true)||null,range:field('Range',true)||null,section:field('Section',true)||null,
    block:null,lot:lotNumber?.[1]||null});
  await link('property_has_location','property','location');

  for (const key of Object.keys(sources).filter(name=>name==='report'||name==='history')) {
    const request = sources[key];
    const original_url = request.url+'?'+Object.keys(request.multiValueQueryString)[0];
    const title = original_url.includes('/PropertyCard/') ? 'Property Record Card' : 'Parcel Detail History';
    const name = await add('file',{name:title+' '+local,file_format:'pdf',original_url},key,'file_'+key);
    await link('property_has_file','property',name);
  }

  // Transfer dates occupy the Date column. The second date printed in the
  // grantor column may be a placeholder. Use the separate deed report to
  // reconcile filing dates and deed types, including older unpriced deeds.
  function date(s) {
    const v = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s);
    const month = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ').indexOf(s.slice(0,3))+1;
    const [m,d,y] = v ? v.slice(1) : [month,s.slice(4,6),s.slice(-4)];
    const iso = [y,String(m).padStart(2,'0'),String(d).padStart(2,'0')].join('-');
    return Number.isNaN(Date.parse(iso)) || new Date(iso).toISOString().slice(0,10)!==iso ? null : iso;
  }
  const transfers = [];
  const transferCells = (left,right) => front.filter(c=>c.y>475 && c.y<585 && c.x>=left && c.x<right);
  const types = transferCells(740,790);
  // Some older sales have a blank Date column. Use only an explicit date
  // printed on that same transfer, never the date from an adjacent row.
  // A long grantor pushes the printed year to the next line. A day in 1900
  // is a placeholder. A row without a date or with an unreadable price is left out.
  for (const c of types) {
    const price = at(front,c.y,677,740);
    const real = s => /^[A-Z][a-z]{2} \d{2}, \d{4}$/.test(s) && !s.endsWith(' 1900') ? date(s) : null;
    const recorded = real(at(front,c.y,396,451));
    const grantor = at(front,c.y,451,650,1.5);
    const next = types.filter(t=>t.y<c.y).reduce((y,t)=>Math.max(y,t.y),0);
    const wrapped = front.find(t=>t.x>=451 && t.x<650 && t.y<c.y-1.5 && t.y>Math.max(next+1.5,c.y-15) && /^\d{4}$/.test(t.value));
    const execution = real((/ - ([A-Z][a-z]{2} \d{2},(?: \d{4})?)$/.exec(grantor)||[])[1]+(/,$/.test(grantor) && wrapped ? ' '+wrapped.value : ''));
    if (!/^(?:\d[\d,]*\.\d{2})?$/.test(price) || !(recorded || (c.value==='Sale' && execution))) continue;
    const data = {ownership_transfer_date:recorded || execution};
    // A zero for an administrative transfer does not document a purchase.
    if (numeric(price)>0) data.purchase_price_amount = numeric(price);
    transfers.push({data,execution,source:'report'});
  }
  const deed = field('Deed Type',true);
  const filed = field('File Date',true), executed = field('Deed Date',true);
  const dt = deed && executed && !/^0\/|\/1900\b/.test(executed) && date(executed);
  if (dt) {
    const candidates = transfers.filter(t=>t.data.ownership_transfer_date===dt || (filed && t.data.ownership_transfer_date===date(filed)));
    if (!candidates.length) transfers.push({source:'history',data:{ownership_transfer_date:dt},deed});
    else {
      // Require an unambiguous execution date when filings share a day.
      const exact=candidates.filter(t=>t.execution===dt);
      if (exact.length===1) exact[0].deed=deed;
      else if (candidates.length===1 && !candidates[0].execution) candidates[0].deed=deed;
    }
  }
  transfers.sort((u,v)=>v.data.ownership_transfer_date.localeCompare(u.data.ownership_transfer_date)
    || (v.data.purchase_price_amount||0)-(u.data.purchase_price_amount||0));
  const deed_type = {'WARRANTY DEED':'Warranty Deed','WARRANTY':'Warranty Deed',
    'QUIT CLAIM':'Quitclaim Deed','QUIT CLAIM DEED':'Quitclaim Deed','QUITCLAIM DEED':'Quitclaim Deed',
    'SPECIAL WARRANTY DEED':'Special Warranty Deed','SPECIAL WARRANTY':'Special Warranty Deed','LIMITED WARRANTY DEED':'Special Warranty Deed',
    'TAX SALE DEED':'Tax Deed','PERSONAL REPRESENTATIVE DEED':'Personal Representative Deed',"ADMINISTRATOR'S DEED":"Administrator's Deed",
    "GUARDIAN'S DEED":"Guardian's Deed","SHERIFF'S DEED":"Sheriff's Deed","TRUSTEE'S DEED":"Trustee's Deed"}[deed.replace(/^CORPORATE /,'')];
  if (deed_type) {
    await add('deed',{deed_type},'history');
    await link('deed_has_file','deed','file_history');
  }
  for (const [index,t] of transfers.entries()) {
    const sale = await add('sales_history',t.data,t.source,'sales_history_'+(index+1));
    await link('property_has_sales_history','property',sale);
    if (deed_type && t.deed) await link('sales_history_has_deed',sale,'deed');
  }

  const years = [];
  function tax(year,row) {
    const value = label => numeric(row[label]);
    if (!/^\d{4}$/.test(year)) return;
    // One incomplete year does not make the other years wrong.
    if (['Land Assessment','Improvements','Gross Assessment','Deductions/Exemptions','Net Assessment','Net Annual Tax']
      .some(label=>!/^-?\$?[\d,]+(?:\.\d{2})?$/.test(row[label]))) return;
    const data = {
      tax_year:+year,property_land_amount:value('Land Assessment'),property_building_amount:value('Improvements'),
      property_assessed_value_amount:value('Gross Assessment'),property_exemption_amount:value('Deductions/Exemptions'),
      property_taxable_value_amount:value('Net Assessment'),yearly_tax_amount:value('Net Annual Tax'),
      monthly_tax_amount:null,period_start_date:null,period_end_date:null
    };
    // Only the current assessment labels the rate as a percentage. Prior
    // columns show dollar-formatted rates and identical "Gross Tax" cells.
    if (/^[\d.]+%$/.test(row['Tax Rate'])) data.millage_rate = Number(row['Tax Rate'].slice(0,-1))*10;
    // Next year's bill is not made yet: the report prints a 1% rate and $0.00.
    if (row['Tax Rate']==='1.000000%' && row['Gross Tax']==='$0.00' && !data.yearly_tax_amount) {
      data.yearly_tax_amount=null;
      delete data.millage_rate;
    }
    years.push(data);
  }
  const now = Object.fromEntries(details.map(s=>s.split(': ')));
  tax(now.Year,now);
  if (!certain && years.length) years[0].property_building_amount=null;
  for (const page of history.slice(1)) {
    for (let i=0;i<page.length;i++) {
      if (page[i] !== 'Tax Year:') continue;
      const start = i+1, end = page.indexOf('Parcel#:',start);
      if (end <= start || end-start>5) throw Error('Tax table width');
      const dates = page.slice(start,end);
      let pos = end;
      const rows = dates.map(()=>({}));
      while (pos<page.length && page[pos]!=='Tax Year:') {
        const label = page[pos++].replace(/:$/,'');
        for (const row of rows) row[label]=page[pos++];
        if (label==='Half Year Tax') break;
      }
      rows.forEach((row,j)=>{
        if (row['Parcel#']!==local) throw invalidSourceRecord;
        tax(dates[j],row);
      });
    }
  }
  for (const [i,data] of years.entries()) {
    // Only the dwelling row, before neighborhood and trending factors.
    // Other buildings have their own separate costs on the same card.
    if (b && data.tax_year === +at(front,596,620,652)) {
      const y = b.find(c=>c.value==='Dwelling' && c.x>=249 && c.x<300)?.y;
      const replacement = numeric(at(b,y,576,615,0.2));
      const depreciated = numeric(at(b,y,636,661,0.2));
      if (replacement>0) data.building_replacement_cost_amount=replacement;
      if (depreciated>0) data.building_depreciated_value_amount=depreciated;
    }
    // Preserve repeated years as separate columns. A zero assessment
    // alongside a nonzero annual tax can be a separate billing period.
    if (i<3 && +at(front,460,605+i*66,668+i*66)===data.tax_year) {
      for (const [y,key] of [[416,'property_land_amount'],[379,'property_building_amount'],[362,'property_assessed_value_amount']]) {
        if (numeric(at(front,y,605+i*66,668+i*66))!==data[key]) data.conflict=true;
      }
    }
    // The two reports disagree about this year.
    if (data.conflict) continue;
    const key = await add('tax',data,'history','tax_'+(i+1));
    await link('property_has_tax','property',key);
    if (data.building_replacement_cost_amount || (i<3 && +at(front,460,605+i*66,668+i*66)===data.tax_year)) await link('tax_has_source_http_request',key,'source_http_request_report');

  }

  await add('parcel',{parcel_identifier:id});
  await link('property_has_parcel','property','parcel');
  const lot = blank('lot_type lot_length_feet lot_width_feet lot_area_sqft landscaping_features view fencing_type fence_height fence_length driveway_material driveway_condition lot_condition_issues');
  const acreageCell=front.find(c=>c.value==='Total Acreage' || c.value==='Parcel Acreage');
  const acreage=acreageCell && numeric(acreageCell.value==='Total Acreage' ? at(front,acreageCell.y,390,455) : at(front,acreageCell.y,670,710));
  // Only actual street frontage is measured. Effective depth is a valuation input.
  const fronts=front.filter(c=>c.x>270 && c.x<310 && /^F-/.test(c.value));
  if (fronts.length===1) {
    const feet=numeric(at(front,fronts[0].y,310,350,2));
    if (Number.isInteger(feet) && feet>0) lot.lot_length_feet=feet;
  }
  if (acreage>0) {
    lot.lot_size_acre=acreage;
    lot.lot_type=acreage>0.25?'GreaterThanOneQuarterAcre':'LessThanOrEqualToOneQuarterAcre';
  }
  await add('lot',lot,'report');
  await link('property_has_lot','property','lot');
  for (const [index,data] of features.entries()) {
    const layout = await add('layout',data,'report','layout_'+(index+1));
    await link('property_has_layout','property',layout);
  }
  for (const [index,data] of features.entries()) {
    if (dwelling && ['Floor','Basement','Attic','Bedroom','Full Bathroom','Half Bathroom / Powder Room','Family Room',
        'Dining Room','Attached Garage','Attached Carport'].includes(data.space_type))
      await link('layout_has_layout',dwelling,'layout_'+(index+1));
  }
  for (const [type,data] of [['structure',structure],['utility',utility]]) {
    if (!Object.values(data).some(v=>v!==null)) continue;
    await add(type,data,'report');
    await link('property_has_'+type,'property',type);
    if (dwelling) await link('layout_has_'+type,dwelling,type);
  }
  // Mailing information belongs to owners, not to the collateral address.
  const line=at(front,524,190,395).replace(/(\d) (TH|ND|RD|ST)\b/g,'$1$2');
  const region=/^([A-Z .'-]+), ([A-Z]{2}) (\d{5})(?:-(\d{4})|--\d+)?$/.exec(at(front,515,190,395));
  let mailing;
  async function ownerLink(type,key) {
    await link(type+'_has_property',key,'property');
    if (!line || !region) return;
    if (!mailing) {
      const data=address(line,region[1],region[2],region[3]+(region[4]?'-'+region[4]:''));
      if (!data.street_number || !data.street_suffix_type || !data.city_name) return;
      mailing=await add('normalized_address',data,'report','normalized_address_mailing');
    }
    await link(type+'_has_mailing_address',key,mailing);
  }
  const cardOwner=front.filter(c=>c.x>=190 && c.x<396 && c.y>538 && c.y<585)
    .sort((a,b)=>b.y-a.y || a.x-b.x).map(c=>c.value).join(' ');
  // Long owner names continue in the next cells of the tax history.
  const ownerAt=info.findIndex(s=>/^Owner Name:/.test(s));
  const ownerName=clean(info.slice(ownerAt,info.findIndex((s,i)=>i>ownerAt && /^Property Address:/.test(s))).join(' ').slice('Owner Name:'.length));
  // The card has room for five lines of names.
  if (!canon(cardOwner)!==!canon(ownerName) || !canon(ownerName).startsWith(canon(cardOwner))) throw Error('Conflicting ownership records');
  const {company,people} = owners(ownerName);
  if (company) {
    await add('company',{name:company,sunbiz_document_number:null});
    await ownerLink('company','company');
  }
  for (const [index,data] of people.entries()) {
    const person = await add('person',data,'history','person_'+(index+1));
    await ownerLink('person',person);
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
    })
  } catch (error) {
    if (error === invalidSourceRecord) return context.reject('INVALID_SOURCE_EVIDENCE')
    throw error
  }
  for (const [method, args] of pending) await context[method](...args)
}
