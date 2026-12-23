/* eslint-disable */
/**
 * Declines the question about the approximate location, which appears a moment after the first sign-in and lies over the
 * bottom of the page. Whether it is there before the next click depends on timing, so it is answered whenever it is in the
 * way. The question itself is tested in quiz-tracking.e2e.cjs.
 */
module.exports.answerLocation = (page) =>
  page.addLocatorHandler(page.locator("[data-testid=location-consent]"), async () => {
    await page.click("[data-testid=location-decline]", { timeout: 2000 }).catch(() => {});
  }, { noWaitAfter: true });
