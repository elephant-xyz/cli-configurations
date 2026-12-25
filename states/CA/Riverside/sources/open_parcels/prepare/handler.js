// Riverside County Open Data, Parcels CREST and Condominiums CREST ("Public Use").
// https://www.arcgis.com/home/item.html?id=47ad3e55e5c94243b1ecf1629d210452
// https://www.arcgis.com/home/item.html?id=f7a19782e3c84c6893f3469963283d06
// These are the result URLs of the Hub Download API for each item's CSV.
export async function fetch({ tools }) {
  const items = {
    parcels: '47ad3e55e5c94243b1ecf1629d210452_50',
    condominiums: 'f7a19782e3c84c6893f3469963283d06_30',
  }
  for (const [name, item] of Object.entries(items))
    await tools.capture.download(name, {
      url: `https://hub.arcgis.com/api/v3/datasets/${item}/downloads/data?format=csv&spatialRefId=2230&where=1%3D1`,
    })
}
