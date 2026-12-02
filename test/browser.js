'use strict';

/* 테스트 공용: 이 샌드박스에서는 chrome 이 스레드를 많이 못 만들어서
   chrome-headless-shell + --single-process 로 띄우고, 실패하면 재시도한다. */

let puppeteer;
try {
  puppeteer = require('puppeteer');
} catch (e) {
  puppeteer = require('/workspace/.cache/uitest/node_modules/puppeteer');
}

const EXEC = process.env.CHROME_PATH ||
  '/workspace/.cache/puppeteer/chrome-headless-shell/linux-148.0.7778.97/chrome-headless-shell-linux64/chrome-headless-shell';

const ARGS = [
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage',
  '--single-process',
  '--no-zygote',
  '--enable-unsafe-swiftshader',
  '--use-angle=swiftshader',
  '--font-render-hinting=none',
  '--autoplay-policy=no-user-gesture-required',
  '--mute-audio'
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch(tries) {
  const n = tries || 8;
  let last;
  for (let i = 0; i < n; i++) {
    try {
      return await puppeteer.launch({
        headless: true,
        protocolTimeout: 600000,
        executablePath: EXEC,
        args: ARGS
      });
    } catch (e) {
      last = e;
      await sleep(2500);
    }
  }
  throw last;
}

async function launchReady(tries) {
  const n = tries || 40;
  let last;
  for (let i = 0; i < n; i++) {
    let browser = null;
    try {
      browser = await launch(1);
      const page = await browser.newPage();
      await page.goto('about:blank');
      await browser.version();
      return browser;
    } catch (e) {
      last = e;
      if (browser) {
        try {
          await browser.close();
        } catch (e2) {
          /* ignore */
        }
      }
      await sleep(3500);
    }
  }
  throw last;
}

module.exports = { launch, launchReady, sleep, EXEC };
