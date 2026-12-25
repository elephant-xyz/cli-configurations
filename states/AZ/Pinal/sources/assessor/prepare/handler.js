const url = 'https://app1.pinal.gov/Search/Parcel-Details.aspx';

// Everything the page prints when the assessor has no record of the parcel.
// "Parcel Number" is the unfilled number label.
const emptyPage = `Assessor Parcel Search PARCEL DETAILS Comparable properties Tax Information Parcel Map Viewer
  Tax Year Chart Property Address Location Share this parcel Print Details
  PROPERTY INFORMATION Parcel NUMBER Parcel Number S/T/R PROPERTY DESCRIPTION SUBDIVISION
  UNIT BLOCK LOT PHASE CABINET SLIDE OWNER INFORMATION PRIMARY OWNER NAME 2 IN C/O
  TAX BILL MAILING ADDRESS PROPERTY ADDRESS(LOCATION) PARCEL ALERT LIST DATE OF RECORDING
  SALE AMOUNT DOCUMENT(S) VALUATION INFORMATION Previous year valuations are subject to
  change as prescribed in the Arizona Revised Statutes. All changes in value may not be
  reflected in this data. For updated/correct figures, please refer to the Treasurer's
  Office website. Tax Year: There is no Valuation Information available for the selected
  year. IMPROVEMENTS Attached Personal Property EXEMPTIONS WIDOW WIDOWER SENIOR FREEZE
  NON-PROFIT DISCLAIMER The data presented on this website is deemed reliable but not
  guaranteed. This information should be used for informational use only and does not
  constitute a legal document for the description of these properties. The Pinal County
  Assessor's Office disclaims any responsibility or liability for any direct or indirect
  damages resulting from the use of this data.`.replace(/\s+/g, '');

export async function fetch({ input, tools }) {
  // Accept exactly one direct selector, including the CLI parcel envelope.
  const value = input.parcel_id ?? input.request_identifier ?? input.parcel?.parcel_identifier;
  if (Object.keys(input).length !== 1 ||
      (input.parcel && Object.keys(input.parcel).length !== 1) ||
      typeof value !== 'string' || !/^(?:\d{8}|\d{3}-\d{2}-\d{3})[0-9A-Z]$/i.test(value)) {
    throw Error('Expected a single Pinal parcel number');
  }
  const apn = value.replace(/-/g, '').toUpperCase();
  const response = await tools.http.get(url + '?parcel_ID=' + apn);
  if (response.status !== 200) throw Error('Pinal Assessor HTTP ' + response.status);
  const $ = tools.cheerio.load(response.text());
  const number = $('[id="lblParcelNum"]');
  let answered = number.text().trim().replace(/-/g, '').toUpperCase() === apn;
  if (number.text() === 'Parcel Number') {
    // Any other text, such as a value, an outage notice or an inline script, keeps the request failing.
    const year = $('#ddlTaxYear').val();
    $('select').remove();
    answered = $('body').text().replace(/\s+/g, '') === emptyPage && /^\d{4}$/.test(year) &&
      !$('#hlAddressLocation').attr('href') &&
      $('#hfCopy').attr('value') === url + '?parcel_ID=' + apn;
  }
  if (number.length !== 1 || !answered ||
      $('form#form1').attr('action') !== './Parcel-Details.aspx?parcel_ID=' + apn) {
    throw Error('Missing or mismatched Pinal parcel');
  }
  await tools.capture.save('parcel-detail', response);
}
