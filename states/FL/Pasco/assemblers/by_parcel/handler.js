// Preserve each contributing CSV row and its position inside the original ZIP.
const tables = {
  parcel: 'Parcel_Num Tax_Area Prop_Use_Code Prop_Use_Desc NBHD_Code Hmstd TotSqFt HstSqFt Acres Just_Value County_Assessed County_Exemptions County_Taxable School_Assessed School_Exemptions School_Taxable NBHD_Desc'.split(' '),
  sales: 'Parcel_Num Sale_Line_Num Sale_Date Sale_Price Sale_VacImp Sale_Qalified_Code Sale_Qualified Sale_Book Sale_Page Sale_Deed_Type'.split(' '),
  site_addresses: 'PARCEL ADDRESS_NUMBER STREET_NAME STREET_SUFFIX CITY ZIP_CODE UNIT_TYPE UNIT_IDENTIFIER'.split(' '),
  building: 'Parcel_Num Bldg_Num Bldg_Section Bldg_Style Bldg_Style_Desc Bldg_EffYrBlt Bldg_ActYrBlt Bldg_Bathrooms Bldg_Use_Code Bldg_Use_Desc Bldg_Quality Bldg_Quality_Desc Bldg_ExtWall_1 Bldg_ExtWall_1_Desc Bldg_ExtWall_2 Bldg_ExtWall_2_Desc Bldg_Observerd_Condition Bldg_Roof_Cover Bldg_Roof_Cover_Desc Bldg_Roof_Struct Bldg_Roof_Structure_Desc Bldg_AC_Type Bldg_AC_Type_Desc Bldg_Heat_Type Bldg_Heat_Type_Desc Bldg_Heat_System Bldg_Heat_System_Desc Bldg_Stories Bldg_Floor_1 Bldg_Floor_1_Desc Bldg_Floor_2 Bldg_Floor_2_Desc Bldg_IntWall_1 Bldg_IntWall_1_Desc Bldg_IntWall_2 Bldg_IntWall_2_Desc Bldg_Total_Sqft Bldg_Heated_Sqft Bldg_Value Bldg_Wall_Height'.split(' '),
  legal: 'Parcel_Num Legal_Desc'.split(' '),
  land: 'Parcel_Num Land_Line_Num Land_Use_Code Land_Use_Desc Land_Zoning Land_Zoning_Desc Land_Units Land_Units_Type Land_Units_Type_Desc Land_Lot_Type Land_Lot_Type_Desc Land_Unit_Price Land_Assessed_Value'.split(' '),
};
const validId = id => typeof id === 'string' && /^\d{2}-\d{2}-\d{2}-[A-Z\d]{4}-[A-Z\d]{5}-[A-Z\d]{4}$/.test(id);

// All fields are quoted, including empty cells. A shifted column must never become evidence.
function parse(text, columns) {
  if (!text.startsWith('"') || !text.endsWith('"')) throw Error('Expected quoted Pasco data');
  const fields = text.slice(1, -1).split('","');
  if (fields.length !== columns.length) throw Error('Invalid Pasco row width');
  return fields.map(value => {
    if (!value.includes('"')) return value;
    if (value.replace(/""/g, '').includes('"')) throw Error('Invalid Pasco quoting');
    return value.replace(/""/g, '"');
  });
}

export async function assemble({ sources, params, tools, emit }) {
  const ids = params?.verification_ids;
  if (Object.keys(params ?? {}).some(k => k !== 'verification_ids') ||
      (ids !== undefined && (!Array.isArray(ids) || !ids.length || ids.length > 100 ||
       !ids.every(validId) || new Set(ids).size !== ids.length))) throw Error('Invalid verification_ids');
  const wanted = ids && new Set(ids);
  const caps = sources.weekly?.[0]?.captures;
  if (sources.weekly?.length !== 1 || caps?.length !== Object.keys(tables).length)
    throw Error('Expected one complete Pasco weekly capture');
  const refs = {};
  const stats = { emitted: 0, missingSite: 0, multipleSites: 0, missingParcel: 0, paddedKeys: 0 };
  const store = tools.createSpillStore({ buckets: wanted ? 4 : 256 });
  try {
    for (const [name, columns] of Object.entries(tables)) {
      const capture = caps.find(c => c.name === name.replace('_', '-'));
      const request = capture?.request;
      if (request?.method !== 'GET' || request.url !== 'https://ftp01.pascopa.com/real_estate/' + name + '.zip' ||
          request.multiValueQueryString || request.body) throw Error('Invalid Pasco request for ' + name);
      // The ten-year subset duplicates rows in sales_all.
      const member = name === 'sales' ? 'sales_all.csv' : name + '.csv';
      const files = tools.listZipMembers(capture).filter(f => f.name === member);
      if (files.length !== 1 || !files[0].size || files[0].is_dir) throw Error('Invalid ZIP member ' + member);
      refs[name] = { from: capture, member };
      let count = 0;
      const reader = tools.openLines({ capture, member }, { encoding: 'latin1' });
      try {
        for (const { line, text } of reader) {
          if (line === 1) {
            if (text !== '"' + columns.join('","') + '"') throw Error('Changed Pasco header for ' + member);
            continue;
          }
          count++;
          const id = text.slice(1, 25);
          // The export contains a few space-padded account keys with no matching situs.
          // Never trim them into a different parcel's group.
          if (validId(id) && /^ +",/.test(text.slice(25))) { stats.paddedKeys++; continue; }
          if (!validId(id) || !text.startsWith('"' + id + '",')) throw Error('Invalid parcel in ' + member + ' line ' + line);
          if (wanted && !wanted.has(id)) continue;
          const row = parse(text, columns);
          store.put(id, { name, line, row });
        }
      } finally { reader.close(); }
      if (!count) throw Error('Empty Pasco file ' + member);
      stats[name] = count;
    }
    for (let bucket = 0; bucket < store.bucketCount; bucket++) {
      const parcels = new Map();
      for (const { key, value } of store.readBucket(bucket)) {
        if (!parcels.has(key)) parcels.set(key, {});
        const group = parcels.get(key);
        (group[value.name] ??= []).push(value);
      }
      for (const [key, group] of parcels) {
        if (!group.parcel) { stats.missingParcel++; continue; }
        if (group.parcel.length !== 1) throw Error('Duplicate Pasco parcel');
        if (!group.site_addresses) { stats.missingSite++; continue; }
        if (group.site_addresses.length !== 1) { stats.multipleSites++; continue; }
        const captures = [];
        for (const [name, items] of Object.entries(group)) {
          const columns = tables[name];
          captures.push({
            name: name === 'site_addresses' ? 'site' : name, type: 'json',
            json: items.map(({ row }) => Object.fromEntries(columns.map((col, i) => [col, row[i]]))),
            provenance: { ...refs[name], lines: items.map(item => item.line) },
          });
        }
        await emit({ record_key: key, parcel: { parcel_identifier: key }, captures });
        stats.emitted++;
      }
    }
    if (!stats.emitted || (wanted && stats.emitted !== wanted.size)) throw Error('Missing eligible Pasco parcel');
    console.log(JSON.stringify(stats));
  } finally { store.close(); }
}
