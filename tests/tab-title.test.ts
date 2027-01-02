import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { tabTitle } from '../src/lib/util'

test('the browser tab names the open company, or only the product when none is open', () => {
  assert.equal(tabTitle('Delmon Trading LLC'), 'Delmon Trading LLC · PROfixs')
  assert.equal(tabTitle(' '), 'PROfixs · Business ERP')
  assert.ok(readFileSync('index.html', 'utf8').includes(`<title>${tabTitle()}</title>`), 'the same words before the app starts')
})
