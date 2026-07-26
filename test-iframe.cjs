const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  
  // Create an HTML file that embeds the app in an iframe
  const fs = require('fs');
  fs.writeFileSync('iframe-test.html', `
    <html>
      <body>
        <h1>Iframe Test</h1>
        <iframe src="http://localhost:3000" width="800" height="600"></iframe>
      </body>
    </html>
  `);
  
  const logs = [];
  page.on('console', msg => logs.push('PAGE LOG: ' + msg.text()));
  page.on('pageerror', err => logs.push('PAGE ERROR: ' + err.message));
  
  await page.goto('file://' + process.cwd() + '/iframe-test.html');
  await page.waitForTimeout(3000);
  console.log(logs.join('\n'));
  await browser.close();
})();
