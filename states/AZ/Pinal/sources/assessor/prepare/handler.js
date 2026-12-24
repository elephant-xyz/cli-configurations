const url = 'https://app1.pinal.gov/Search/Parcel-Details.aspx';

// Everything the form prints before its disclaimer when the assessor has no record
// of the parcel. "Parcel Number" is the unfilled number label.
const emptyForm = `PARCEL DETAILS Comparable properties Tax Information Parcel Map Viewer
  Tax Year Chart Property Address Location Share this parcel Print Details
  PROPERTY INFORMATION Parcel NUMBER Parcel Number S/T/R PROPERTY DESCRIPTION SUBDIVISION
  UNIT BLOCK LOT PHASE CABINET SLIDE OWNER INFORMATION PRIMARY OWNER NAME 2 IN C/O
  TAX BILL MAILING ADDRESS PROPERTY ADDRESS(LOCATION) PARCEL ALERT LIST DATE OF RECORDING
  SALE AMOUNT DOCUMENT(S) VALUATION INFORMATION Previous year valuations are subject to
  change as prescribed in the Arizona Revised Statutes. All changes in value may not be
  reflected in this data. For updated/correct figures, please refer to the Treasurer's
  Office website. Tax Year: There is no Valuation Information available for the selected
  year. IMPROVEMENTS Attached Personal Property EXEMPTIONS WIDOW WIDOWER SENIOR FREEZE
  NON-PROFIT`.replace(/\s+/g, '');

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
  // Any extra text, such as a value or an outage notice, keeps the request failing.
  const form = $('form#form1').clone();
  form.find('script, select').remove();
  const noRecord = form.text().replace(/\s+/g, '').startsWith(emptyForm + 'DISCLAIMER') &&
    !$('#hlAddressLocation').attr('href') &&
    $('#hfCopy').attr('value') === url + '?parcel_ID=' + apn &&
    /^\d{4}$/.test($('#ddlTaxYear').val());
  if (number.length !== 1 ||
      (!noRecord && number.text().trim().replace(/-/g, '').toUpperCase() !== apn) ||
      $('form#form1').attr('action') !== './Parcel-Details.aspx?parcel_ID=' + apn) {
    throw Error('Missing or mismatched Pinal parcel');
  }
  await tools.capture.save('parcel-detail', response);
}
