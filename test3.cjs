const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.on('console', msg => console.log('PAGE LOG:', msg.text()));
  page.on('pageerror', err => console.log('PAGE ERROR:', err.message));
  await page.goto('http://localhost:3000');
  await page.waitForTimeout(3000);
  const html = await page.evaluate(() => document.body.innerHTML);
  console.log('HTML CONTENT:', html.substring(0, 500));
  await browser.close();
})();
