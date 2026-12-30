import assert from 'node:assert/strict'
import test from 'node:test'
import { collateralAddresses, isCreditLine, propertyEvidence } from '../states/FL/Hillsborough/transforms/mortgage/handler.js'

// Made-up wording and addresses.
const page = (text) => [{ vision: text, livetext: text }]
const lines = (text) => collateralAddresses(text)?.map((a) => a.line)
const LEAD = 'the following described property located in the County of HILLSBOROUGH, State of Florida: Lot 1. which has the address of '

test('only a deed that secures a credit line itself counts as one', () => {
  for (const text of [
    'MORTGAGE (the maximum amount under the Credit Agreement) shall not exceed Fifty Thousand Dollars',
    'HOME EQUITY LINE OF CREDIT MORTGAGE', 'The Credit Limit is $50,000.00.', 'Dollars (U.S. $50,000.00) ("Credit Limit").',
    'incur indebtedness up to a credit limit of U.S. $50,000.00', 'in a principal amount outstanding not to exceed Fifty Thousand',
  ])
    assert.equal(isCreditLine(page(text)), true, text)
  for (const text of ['This Mortgage is junior to a line of credit of another lender.', 'shall not exceed the maximum principal amount that is three times the original'])
    assert.equal(isCreditLine(page(text)), false, text)
})

test('the city can stand after the page break, beside the watermark', () => {
  assert.deepEqual(lines(LEAD + '100 SAMPLE CT (Street) © Forms Group 1991 All Rights Reserved Page 1 of 6 Instrument #: 2026000001, Pg 2 of 6 UNCE UNC TAMPA _, Florida 3 3 6 0 2 - 1 2 3 4 (herein "Property Address"); (City) (Zip Code)'),
    ['100 SAMPLE CT, TAMPA, Florida 33602-1234'])
  assert.deepEqual(lines(LEAD + '100 SAMPLE.DR, TAMPA [sweet] [Cily] Florida 33602 ("Property Address")'), ['100 SAMPLE DR, TAMPA, Florida 33602'])
})

test('other clauses that name the collateral are read, the address of the borrower is not', () => {
  const o = propertyEvidence(page("Mortgagor's right, title, and interest in and to the following described property located in the County of HILLSBOROUGH COUNTY, State of Florida: Address: 100 SAMPLE CIR, TAMPA, Florida 33602 Legal Description: Lot 1"), {})
  assert.equal(o.address.street_name, 'SAMPLE')
  assert.equal(propertyEvidence(page('which has the street address of 100 Sample Dr, Tampa, FL 33602 together with the described property'), {}).reason, 'MISSING_PROPERTY_ADDRESS')
  assert.equal(propertyEvidence(page('Borrower, whose address is 100 Sample Dr, Tampa, FL 33602'), {}).reason, 'MISSING_PROPERTY_ADDRESS')
})

test('pieces of the clerk\'s stamp inside the clause are not part of the address', () => {
  assert.deepEqual(lines(LEAD + 'COPY 100 Sample Lake Lane COPY CERTIFIED Tampa, Florida 33602 ("Property Address")'), ['100 Sample Lake Lane Tampa, Florida 33602'])
  assert.deepEqual(lines(LEAD + '100 S SAMPLE AVE, TAMPA, [Steel! [City] Florida 33602 (Property Address)'), ['100 S SAMPLE AVE, TAMPA, Florida 33602'])
  // Only capitals are stamp pieces.
  assert.deepEqual(lines(LEAD + '100 Copy Center Dr, Tampa, Florida 33602 ("Property Address")'), ['100 Copy Center Dr, Tampa, Florida 33602'])
})
