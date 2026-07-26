const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const logs = [];
  page.on('console', msg => logs.push('PAGE LOG: ' + msg.text()));
  page.on('pageerror', err => logs.push('PAGE ERROR: ' + err.message));
  await page.goto('http://localhost:3000');
  await page.waitForTimeout(3000);
  console.log(logs.join('\n'));
  await browser.close();
})();
