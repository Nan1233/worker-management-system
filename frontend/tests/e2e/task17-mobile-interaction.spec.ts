import {test,expect} from '@playwright/test';
import {phoneContext,loginWorker,hashPath,route} from './helpers';
test('E2E04 real touch focus scroll and sticky worker navigation',async({browser})=>{
 const c=await phoneContext(browser);try{
 const p=await c.newPage();const errors:string[]=[];p.on('pageerror',e=>errors.push(e.message));p.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await loginWorker(p,'E2E-ALL');
 const nav=p.getByRole('navigation',{name:'Điều hướng trên điện thoại'});
 await nav.getByRole('button',{name:'Sản xuất'}).tap();
 await expect.poll(()=>hashPath(p)).toBe('/worker/process/select');
 await p.locator('.worker-process-card').filter({hasText:'K1'}).tap();
 await expect.poll(()=>hashPath(p)).toBe('/worker/process/kiem-1');
 const product=p.locator('#productName');await expect(product).toBeEnabled();await product.tap();await expect(product).toBeFocused();
 await product.pressSequentially('E2ELIFEK1');await p.locator('.autocomplete-menu .autocomplete-option-main').filter({hasText:/^E2ELIFEK1$/}).tap();
 await expect(product).toHaveValue('E2ELIFEK1');
 const hours=p.locator('[data-worker-time-part="actual-hours"]');await hours.tap();await expect(hours).toBeFocused();await hours.fill('2');
 const ok=p.locator('#ttOk');await ok.scrollIntoViewIfNeeded();await ok.tap();await expect(ok).toBeFocused();await ok.fill('31');await ok.press('Tab');await expect(ok).toHaveValue('31');
 const geometry=await p.evaluate(()=>{const n=document.querySelector('.worker-mobile-nav')!.getBoundingClientRect();return {touch:navigator.maxTouchPoints,w:innerWidth,scroll:document.documentElement.scrollWidth,top:n.top,bottom:n.bottom,height:innerHeight,position:getComputedStyle(document.querySelector('.worker-mobile-nav')!).position}});
 expect(geometry.touch).toBeGreaterThan(0);expect(geometry.w).toBe(390);expect(geometry.scroll).toBeLessThanOrEqual(geometry.w+1);expect(['fixed','sticky']).toContain(geometry.position);expect(geometry.top).toBeGreaterThan(0);expect(geometry.bottom).toBeLessThanOrEqual(geometry.height+1);
 await p.screenshot({path:test.info().outputPath('mobile-touch-form.png'),animations:'disabled'});
 await nav.getByRole('button',{name:'Cá nhân'}).tap();await expect.poll(()=>hashPath(p)).toBe('/worker/profile');await expect(p.getByRole('button',{name:'Đăng xuất tài khoản'})).toBeVisible();
 await p.screenshot({path:test.info().outputPath('mobile-profile.png'),animations:'disabled'});
 expect(errors).toEqual([]);console.log('TASK17_E2E04_TOUCH_STICKY_PASS');
 }finally{await c.close();}
});
