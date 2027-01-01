// Adams County Colorado Government, CC BY 4.0 https://creativecommons.org/licenses/by/4.0/
// https://www.arcgis.com/home/item.html?id=3309d11bc608475d82ac8b749779a907 (Parcels)
// https://www.arcgis.com/home/item.html?id=a6f481d1db6c4d1c980c05c90f84eb2a (Addresses)
// https://www.arcgis.com/home/item.html?id=c518fafaabf8476fb83d5a7b7b1aa7be (Property Sales)
// Projected fields and WGS84 geometry, related by PARCELNB, normalized addresses,
// linked transfers and counts per reception. No warranties. Approximate boundaries
// only, unsuitable for surveys or engineering. See item pages for full disclaimers.
const root = 'https://services3.arcgis.com/4PNQOtAivErR7nbT/ArcGIS/rest/services/';
const projection = {
  Parcels: 'PIN,PARCELNB,SUBNAME,STREETNO,STREETDIR,STREETNAME,STREETSUF,STREETPOSTDIR,STREETALP,LOCCITY,LOCZIP,CONCATADDR1,CONCATADDR2,LEGAL',
  Addresses: 'PIN,PARCELNB,St_Num,St_Dir,St_Name,St_Type,Unit,MH_Space,ADDR_FULL',
  Property_Sales: 'pin,parcelnb,recptno,book,page,deedtype,saledt,salep',
};

export async function fetch({ input, tools, params = {} }) {
  const keys = input && typeof input === 'object' && !Array.isArray(input) ? Object.keys(input) : [];
  if (Object.keys(params).length || keys.length !== 1 ||
      !['request_identifier', 'parcel_id'].includes(keys[0]) ||
      typeof input[keys[0]] !== 'string' || !/^[A-Z0-9]{13}$/.test(input[keys[0]]))
    throw Error('INVALID_PARCEL_SELECTOR');
  const id = input[keys[0]];

  async function query(layer, name, options, fields) {
    const response = await tools.http.request({
      url: root + layer + '/FeatureServer/0/query',
      method: 'GET',
      multiValueQueryString: { ...options, f: ['json'] },
    });
    if (response.status !== 200) throw Error('ASSESSOR_HTTP_FAILURE');
    const data = response.json();
    if (data.error || data.exceededTransferLimit || !Array.isArray(data.features))
      throw Error('INCOMPLETE_ASSESSOR_RESPONSE');
    const allowed = new Set(fields.split(','));
    const rows = data.features.map(f => f.attributes);
    if (data.fields?.some(field => !allowed.has(field.name)) ||
        rows.some(a => !a || Object.keys(a).length !== allowed.size ||
          Object.keys(a).some(k => !allowed.has(k))) ||
        /@|\bR\d{6,}\b|\b\d{3}-\d{2}-\d{4}\b|\b\d{3}[-. ]\d{3}[-. ]\d{4}\b/i.test(JSON.stringify(rows)))
      throw Error('UNEXPECTED_ASSESSOR_FIELDS');
    if (name !== 'receptions' && rows.some(a =>
        (a.PARCELNB ?? a.parcelnb) !== id || (a.PIN ?? a.pin) !== id.slice(1)))
      throw Error('PARCEL_MISMATCH');
    await tools.capture.save(name, response);
    return rows;
  }

  async function parcelRows(layer) {
    const geometry = layer !== 'Property_Sales';
    return query(layer, layer.toLowerCase().replace(/_/g, '-'), {
      where: ["PARCELNB='" + id + "'"],
      outFields: [projection[layer]],
      returnGeometry: [String(geometry)],
      ...(geometry ? { outSR: ['4326'] } : {}),
    }, projection[layer]);
  }
  const parcels = await parcelRows('Parcels');
  const sites = await parcelRows('Addresses');
  // Addresses may be blank for a parcel or list several rows. The transforms compare the parts.
  const line = v => (v ?? '').toUpperCase().replace(/\s+/g, ' ').trim()
    .replace(/ (?:UNIT ?)?# ?/, ' #').replace(/ ROAD(?= #|$)/, ' RD').replace(/ PKY/, ' PKWY')
    // `CIRE` is Circle East.
    .replace(/ (BLVD|CIR|CT|DR|PKWY)([NSEW])(?= #|$)/, ' $1 $2');
  const situs = line(parcels[0]?.CONCATADDR1);
  const listed = sites.filter(a => line(a.ADDR_FULL));
  const own = listed.filter(a => line(a.ADDR_FULL) === situs && !a.MH_Space?.trim());
  if (parcels.length !== 1 || !/^[1-9]\d* .*[A-Z]/.test(situs) ||
      (listed.length && !own.length) || (situs.includes('#') && own.length !== listed.length))
    throw Error('AMBIGUOUS_SITUS');

  const sales = await parcelRows('Property_Sales');
  const docs = sales.map(r => r.recptno);
  if (!docs.length) return;
  if (docs.some(d => typeof d !== 'string' || !/^[A-Z0-9-]+$/.test(d)) ||
      new Set(docs).size !== docs.length)
    throw Error('AMBIGUOUS_RECEPTION');
  // A single reception can cover many parcels. Never apportion its price.
  const counts = await query('Property_Sales', 'receptions', {
    where: ['recptno IN (' + docs.map(d => "'" + d + "'").join(',') + ')'],
    groupByFieldsForStatistics: ['recptno'],
    outStatistics: [JSON.stringify([
      { statisticType: 'count', onStatisticField: 'parcelnb', outStatisticFieldName: 'parcels' },
    ])],
    returnGeometry: ['false'],
  }, 'recptno,parcels');
  if (counts.length !== docs.length || docs.some(d => !counts.some(r =>
      r.recptno === d && Number.isSafeInteger(r.parcels) && r.parcels > 0)))
    throw Error('INCOMPLETE_RECEPTION_COUNTS');
}
