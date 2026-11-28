/** Always finalise UI results, even if Playwright's reporter list is overridden. */
import { close } from '../../scripts/qa/lib.mjs';
import { finalizeUiResults } from './helpers/qa-results.mjs';

export default async function globalTeardown() {
  finalizeUiResults();
  await close();
}
