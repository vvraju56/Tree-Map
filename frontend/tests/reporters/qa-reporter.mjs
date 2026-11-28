/** Playwright reporter that finalises Phase 16 structured QA results. */
import { finalizeUiResults } from '../helpers/qa-results.mjs';

export default class QaReporter {
  onEnd() {
    finalizeUiResults();
  }
}
