const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto('http://localhost:3000');
  await page.waitForTimeout(3000);
  
  // Check if min-h-screen applies height
  const height = await page.evaluate(() => {
    const el = document.querySelector('#root > div');
    return el ? el.offsetHeight : -1;
  });
  console.log('Root div height:', height);
  
  await browser.close();
})();
