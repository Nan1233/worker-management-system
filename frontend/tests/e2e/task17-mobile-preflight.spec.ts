import { test, expect } from '@playwright/test';
import { phoneContext, roleContext } from './helpers';

test('Chromium mobile engine and actual touch context preflight', async ({browser, browserName, page}, info) => {
  expect(info.project.name).toBe('chromium-mobile');
  expect(browserName).toBe('chromium');
  expect(browser.browserType().name()).toBe('chromium');
  expect(info.project.use.isMobile).toBe(true);
  expect(info.project.use.hasTouch).toBe(true);
  expect(info.project.use.viewport).toEqual({width:390,height:844});
  const contexts = [await phoneContext(browser), await roleContext(browser)];
  try {
    for (const p of [page, ...await Promise.all(contexts.map(c=>c.newPage()))]) {
      await p.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><button id="probe">Touch</button><script>document.querySelector("#probe").addEventListener("touchstart",()=>document.body.dataset.touch="yes")</script>');
      expect(p.viewportSize()).toEqual({width:390,height:844});
      const actual=await p.evaluate(()=>({width:innerWidth,height:innerHeight,touch:navigator.maxTouchPoints,coarse:matchMedia('(pointer: coarse)').matches,ua:navigator.userAgent}));
      expect(actual.width).toBe(390);
      expect(actual.height).toBe(844);
      expect(actual.touch).toBeGreaterThan(0);
      expect(actual.coarse).toBe(true);
      await p.locator('#probe').tap();
      await expect(p.locator('body')).toHaveAttribute('data-touch','yes');
      console.log('TASK17_E2E04_CHROMIUM_MOBILE_CONTEXT_PASS',JSON.stringify(actual));
    }
  } finally { await Promise.all(contexts.map(c=>c.close())); }
});
