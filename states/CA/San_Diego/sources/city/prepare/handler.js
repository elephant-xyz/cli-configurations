// Issued approvals of the City of San Diego since 2003, one file, renewed every day.
// https://data.sandiego.gov/datasets/development-permits/ (Public Domain Dedication and License)
export async function fetch({ tools }) {
  await tools.capture.download('permits', {
    url: 'https://seshat.datasd.org/development_permits/approvals_issued_datasd.csv',
  })
}
