import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test.use({launchOptions:{args:['--autoplay-policy=no-user-gesture-required','--enable-unsafe-swiftshader']}});
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vicuto-effects-'));
const red=path.join(tmp,'effects-red.mp4'), green=path.join(tmp,'effects-green.mp4'), pattern=path.join(tmp,'effects-pattern.mp4');
test.beforeAll(()=>{
  for(const [color,file] of [['red',red],['green',green]])execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','color=c='+color+':s=320x180:r=30:d=2','-c:v','libx264','-pix_fmt','yuv420p',file]);
  execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','testsrc2=s=320x180:r=30:d=2','-c:v','libx264','-pix_fmt','yuv420p',pattern]);
});
test.afterAll(()=>fs.rmSync(tmp,{recursive:true,force:true}));

test('color grading, LUT, mask and chroma key use the shared shader in preview and export',async({page})=>{
  await page.goto('/');await page.evaluate(()=>localStorage.clear());await page.reload();
  await page.getByTestId('import-file').setInputFiles([red,green]);await expect(page.getByTestId('bin-item')).toHaveCount(2);
  await page.getByRole('button',{name:'Add effects-red.mp4 to timeline'}).click();
  const px=(x=.5,y=.5)=>page.getByTestId('preview-canvas').evaluate((c:HTMLCanvasElement,[x,y])=>Array.from(c.getContext('2d')!.getImageData(Math.floor(c.width*x),Math.floor(c.height*y),1,1).data).slice(0,3),[x,y]);
  await expect.poll(async()=>(await px())[0]).toBeGreaterThan(180);
  await page.getByText('Color adjustments',{exact:true}).click();
  const select=page.getByLabel('Filter preset');
  await select.selectOption('Mono');
  await expect.poll(async()=>{const v=await px();return Math.max(...v)-Math.min(...v)}).toBeLessThan(8);
  await select.selectOption('Neutral');
  const bytes:string[]=[];
  for(let b=0;b<2;b++)for(let g=0;g<2;g++)for(let r=0;r<2;r++)bytes.push([1-r,1-g,1-b].join(' '));
  await page.getByLabel('Import 3D LUT (.cube)').setInputFiles({name:'invert.cube',mimeType:'text/plain',buffer:Buffer.from('LUT_3D_SIZE 2\n'+bytes.join('\n'))});
  const isCyan=([r,g,b]:number[])=>r<50&&g>180&&b>180;
  await expect.poll(async()=>isCyan(await px())).toBe(true);
  await page.getByRole('button',{name:'Remove LUT'}).click();
  await page.getByText('Effects and masks',{exact:true}).click();
  const mask=page.getByLabel('Mask',{exact:true});
  await mask.selectOption('ellipse');
  await expect.poll(async()=>(await px())[0]).toBeGreaterThan(180);
  await expect.poll(async()=>(await px(.02,.02))[0]).toBeLessThan(25);
  await page.getByLabel('Invert mask').check();
  await expect.poll(async()=>(await px())[0]).toBeLessThan(25);
  await mask.selectOption('none');
  await page.getByRole('button',{name:'Add effects-green.mp4 to timeline'}).click();
  await page.getByTestId('ruler').scrollIntoViewIfNeeded();
  const ruler=(await page.getByTestId('ruler').boundingBox())!;
  await page.mouse.click(ruler.x+42,ruler.y+10);
  await expect.poll(async()=>(await px())[1]).toBeGreaterThan(85);
  await page.getByText('Effects and masks',{exact:true}).click();
  await page.getByLabel('Chroma key (green)').check();
  await expect.poll(async()=>(await px()).every(v=>v<25)).toBe(true);
  for(let i=0;i<5;i++)await page.getByRole('button',{name:'Shorten timeline by 10 seconds'}).click();
  await page.getByRole('button',{name:'Export MP4'}).click();
  await page.getByRole('button',{name:/^720p/}).click();
  await page.getByRole('group',{name:'Frame rate'}).getByRole('button',{name:'24',exact:true}).click();
  await page.getByRole('button',{name:'Export',exact:true}).click();
  const dl=page.getByTestId('download');await expect(dl).toBeVisible({timeout:100_000});
  const [d]=await Promise.all([page.waitForEvent('download'),dl.click()]);
  const file=(await d.path())!;
  const rgb=execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-ss','3','-i',file,'-frames:v','1','-vf','crop=iw/2:ih/2:iw/4:ih/4,scale=1:1:flags=area','-f','rawvideo','-pix_fmt','rgb24','-']);
  expect([...rgb].every(v=>v<30)).toBe(true);
});

test('all grading and animated visual controls change the sampled picture and reset',async({page})=>{
  await page.goto('/');await page.evaluate(()=>localStorage.clear());await page.reload();
  await page.getByTestId('import-file').setInputFiles(pattern);
  await expect(page.getByTestId('bin-item')).toHaveCount(1);
  await page.getByRole('button',{name:'Add effects-pattern.mp4 to timeline'}).click();
  const sample=()=>page.getByTestId('preview-canvas').evaluate((c:HTMLCanvasElement)=>{
    const scratch=new OffscreenCanvas(80,45);const g=scratch.getContext('2d')!;
    g.drawImage(c,0,0,80,45);return Array.from(g.getImageData(0,0,80,45).data);
  });
  await expect.poll(async()=>(await sample()).some((v,i)=>i%4!==3&&v>100)).toBe(true);
  const base=await sample();
  const difference=async()=>{const p=await sample();return p.reduce((sum,v,i)=>sum+Math.abs(v-base[i]),0);};
  const set=async(name:string,v:number)=>{
    const input=page.getByRole('spinbutton',{name,exact:true});await input.fill(String(v));await input.press('Enter');
  };
  await page.getByText('Color adjustments',{exact:true}).click();
  for(const name of ['Brightness','Contrast','Saturation','Temperature','Tint','Exposure','Highlights','Shadows','Vignette','Sharpen','Blur']){
    await set(name,100);await expect.poll(difference).toBeGreaterThan(100);
    await set(name,0);await expect.poll(difference).toBeLessThan(100);
  }
  await page.getByText('Effects and masks',{exact:true}).click();
  for(const name of ['Mosaic','Glitch','RGB split','Film grain','Zoom shake']){
    await set(name,100);await expect.poll(difference).toBeGreaterThan(100);
    await set(name,0);await expect.poll(difference).toBeLessThan(100);
  }
  await page.getByLabel('Mirror',{exact:true}).check();await expect.poll(difference).toBeGreaterThan(100);
  await page.getByLabel('Mirror',{exact:true}).uncheck();await expect.poll(difference).toBeLessThan(100);
});
