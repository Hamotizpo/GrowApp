const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const logs = [];
  page.on('console', msg => {
    logs.push('PAGE LOG: ' + msg.text());
  });
  page.on('pageerror', err => {
    logs.push('PAGE ERROR: ' + err.message);
  });
  
  // Set localStorage or mock before it loads if possible? No we can't easily mock useAuth.
  
  await page.goto('http://localhost:3000');
  await page.waitForTimeout(3000);
  console.log(logs.join('\n'));
  
  const html = await page.evaluate(() => document.body.innerHTML);
  console.log('HTML CONTENT:', html.substring(0, 500));
  
  await browser.close();
})();
