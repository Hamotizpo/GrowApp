const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext();
  const page = await context.newPage();
  
  const logs = [];
  page.on('console', msg => logs.push('PAGE LOG: ' + msg.text()));
  page.on('pageerror', err => logs.push('PAGE ERROR: ' + err.message));
  
  await page.goto('http://localhost:3000');
  await page.waitForTimeout(1000);
  
  // Try to click "Continue with Google" if it exists, to see if it throws an error
  try {
    const html = await page.evaluate(() => document.body.innerHTML);
    if (html.includes('Continue with Google')) {
      console.log('Login button found');
    }
  } catch(e) {}
  
  console.log(logs.join('\n'));
  await browser.close();
})();
