const entities = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ' }
const clean = text => text?.replace(/&(?:#(\d+)|(amp|lt|gt|quot|nbsp));/g, (_, code, name) => name ? entities[name] : String.fromCharCode(code)).replace(/\s+/g, ' ').trim()

/** The facts of a permit page. Its description can name private persons, so that only what it says about the kind of work is kept. */
export function facts(html) {
  const label = id => clean(RegExp('<span id="ctl00_PlaceHolderMain_lbl' + id + '"[^>]*>([^<]*)<').exec(html)?.[1])
  const [, street, place] = /<td class='NotBreakWord'><span class='fontbold'>([^<]*)<\/span>(?:<br\/>)?([^<]*)</.exec(html) ?? []
  const description = clean(/Project Description:<\/span>[\s\S]*?<\/table>/.exec(html)?.[0].replace(/<[^>]*>/g, ' ')) ?? ''
  return {
    number: label('PermitNumber'), type: label('PermitType'), status: label('RecordStatus'),
    street: clean(street), place: clean(place),
    parcels: [...new Set(Array.from(html.matchAll(/>Parcel Number:\s*([\w-]+)/g), m => m[1]))],
    // Field investigations and standard plans have the numbers of permits.
    no_permit: /NOT A PERMIT|\bESTABLISH\S* (?:A )?STANDARD PLAN/i.test(description),
    fence: /\bFENC/i.test(description), elevator: /\bELEVATOR|\bLIFT\b/i.test(description),
  }
}

/** The dates of a permit's processing status, which names the staff too: "Marked as Issued on 05/14/2019 by ...". */
export function dates(html) {
  let stage
  const steps = []
  for (const [, title, result, month, day, year] of html.matchAll(
    /<td class='ACA_ALeft' width='770px' >([^<]*)<|Marked as <span[^>]*>([^<]*)<\/span> on <span[^>]*>(\d\d)\/(\d\d)\/(\d{4})</g)) {
    if (title !== undefined) stage = title.trim()
    else steps.push({ stage, result, day: [year, month, day].join('-') })
  }
  const days = (stage, results) => [...new Set(steps.filter(step => step.stage === stage && results.test(step.result)).map(step => step.day))].sort()
  const finals = days('Inspections', /^(?:Final|Complete|CO Issued|CO Not Required)$/)
  return {
    issued: days('Permit Issuance', /^Issued$/)[0] ?? null,
    // Of two different days neither is proven.
    finaled: finals.length === 1 ? finals[0] : null,
  }
}

export async function assemble({ sources, params, tools, emit }) {
  if (!sources.county_permits?.length || Object.keys(params ?? {}).length) throw Error('Expected San Bernardino County permits')
  for (const { captures } of sources.county_permits) {
    const [page, progress] = ['permit', 'progress'].map(name => captures.find(capture => capture.name === name))
    // Copied, because a piece of a text keeps the whole page in memory.
    const json = JSON.parse(JSON.stringify(facts(tools.readText(page))))
    await emit({
      record_key: json.number,
      captures: [
        { name: 'permit', type: 'json', json, provenance: { from: page, selector: '#ctl00_PlaceHolderMain_dvContent' } },
        { name: 'progress', type: 'json', json: dates(JSON.parse(tools.readText(progress)).d), provenance: { from: progress } },
      ],
    })
  }
}
