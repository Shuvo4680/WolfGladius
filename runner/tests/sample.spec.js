const { test, expect } = require('@playwright/test');
const suite = require('../test-cases/sample.json');

test.describe(suite.suite_name, () => {

  for (const tc of suite.test_cases) {

    test(`${tc.id}: ${tc.name}`, async ({ page }) => {

      await page.setContent(`
        <!DOCTYPE html>
        <html>
          <head>
            <title>WolfGladius Test Page</title>
          </head>
          <body>
            <h1>WolfGladius Runner</h1>
            <button id="runBtn"
              onclick="document.getElementById('result').innerText='Test Executed'">
              Run Test
            </button>
            <p id="result">Not Executed</p>
          </body>
        </html>
      `);

      switch (tc.type) {

        case 'title':
          await expect(page).toHaveTitle(tc.expected);
          break;

        case 'text':
          await expect(page.locator(tc.selector))
            .toHaveText(tc.expected);
          break;

        case 'click':
          await page.locator(tc.selector).click();
          await expect(page.locator(tc.verify_selector))
            .toHaveText(tc.expected);
          break;

        default:
          throw new Error(`Unsupported test type: ${tc.type}`);
      }

    });

  }

});