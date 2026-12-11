import { chromium } from 'playwright';
console.log('launching');
const browser = await chromium.launch({channel:'chrome',headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
const page = await browser.newPage({viewport:{width:1920,height:970}});
page.on('pageerror', e=>console.log('ERROR',e.message));
console.log('loading app');
await page.goto('http://127.0.0.1:5173/#workspace');
await page.getByRole('button',{name:/PDF Book Reader/}).click();

await page.locator('input[type=file]').setInputFiles(process.argv[2]);
await page.waitForFunction(()=>document.querySelector('.reader-page-surface canvas')?.width>0);
const number=()=>page.getByRole('spinbutton',{name:'Current page'}).inputValue();
console.log('initial',await number());
await page.getByRole('button',{name:'Next page',exact:true}).click();
await page.waitForTimeout(180);
await page.locator('.reader-book-viewport').evaluate(el=>{el.style.height='calc(100% - 17px)'});
await page.waitForTimeout(1300);
console.log('after resize during turn',await number());
if (await number() !== '3') process.exitCode=1;
await browser.close();

