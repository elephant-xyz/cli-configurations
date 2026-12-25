// The county's row in the statewide parcel layer of FloridaGIO. It still has parcel numbers that
// the county has retired. Owner columns are not requested.
const url =
  'https://services9.arcgis.com/Gh9awoU677aKree0/arcgis/rest/services/Florida_Statewide_Cadastral/FeatureServer/0/query'
const outFields =
  'CO_NO,PARCEL_ID,PARCELNO,FILE_T,ASMNT_YR,DOR_UC,NO_BULDNG,NO_RES_UNT,ACT_YR_BLT,EFF_YR_BLT,LND_SQFOOT,S_LEGAL,TWN,RNG,SEC,PHY_ADDR1,PHY_ADDR2,PHY_CITY,PHY_ZIPCD'

export async function fetch({ input, tools }) {
  const [key, ...others] = Object.keys(input)
  const id = input[key]
  if (
    others.length ||
    !['parcel_id', 'request_identifier'].includes(key) ||
    typeof id !== 'string' ||
    !/^(?!0+$)\d{4}[A-Z0-9]{8}$/.test(id)
  )
    throw Error('Supply one Volusia parcel number')
  const response = await tools.http.request({
    method: 'GET',
    url,
    multiValueQueryString: {
      where: [`CO_NO=74 AND PARCEL_ID='${id}'`],
      outFields: [outFields],
      returnGeometry: ['true'],
      outSR: ['4326'],
      f: ['json'],
    },
  })
  if (response.status !== 200) throw Error('State roll HTTP ' + response.status)
  const { error, features, exceededTransferLimit } = response.json()
  if (
    error ||
    exceededTransferLimit ||
    features?.length !== 1 ||
    features[0].attributes?.PARCEL_ID !== id
  )
    throw Error('Expected one row of the state roll')
  await tools.capture.save('roll', response)
}
