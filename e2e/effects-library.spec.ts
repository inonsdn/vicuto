import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test.use({launchOptions:{args:['--autoplay-policy=no-user-gesture-required','--enable-unsafe-swiftshader']}});
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vicuto-effect-library-'));
const red=path.join(tmp,'fx-red.mp4'), green=path.join(tmp,'fx-green.mp4'), pattern=path.join(tmp,'fx-pattern.mp4');
test.beforeAll(()=>{
  for(const [color,file] of [['red',red],['green',green]])execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','color=c='+color+':s=320x180:r=30:d=2','-c:v','libx264','-pix_fmt','yuv420p',file]);
  execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','testsrc2=s=320x180:r=30:d=2','-c:v','libx264','-pix_fmt','yuv420p',pattern]);
});
test.afterAll(()=>fs.rmSync(tmp,{recursive:true,force:true}));

test('mask/key and all blend modes composite between tracks, chroma key exports the lower layer',async({page})=>{
  await page.goto('/');await page.evaluate(()=>localStorage.clear());await page.reload();
  await page.getByTestId('import-file').setInputFiles([red,green]);await expect(page.getByTestId('bin-item')).toHaveCount(2);
  await page.getByRole('button',{name:'Add fx-red.mp4 to timeline'}).click();
  await page.getByTestId('bin-item').filter({hasText:'fx-green.mp4'}).dragTo(page.getByTestId('lane-V2'),{targetPosition:{x:0,y:30}});
  const top=page.getByTestId('lane-V2').getByTestId('clip');
  await expect(top).toHaveCount(1);
  await top.press('Enter');
  const px=(x=.5,y=.5)=>page.getByTestId('preview-canvas').evaluate((c:HTMLCanvasElement,[x,y])=>Array.from(c.getContext('2d')!.getImageData(Math.floor(c.width*x),Math.floor(c.height*y),1,1).data).slice(0,3),[x,y]);
  const isRed=([r,g,b]:number[])=>r>180&&g<45&&b<45;
  const isGreen=([r,g,b]:number[])=>g>85&&r<45&&b<45;
  const isBlack=(v:number[])=>v.every(x=>x<25);
  const isYellow=([r,g,b]:number[])=>r>180&&g>85&&b<45;
  await expect.poll(async()=>isGreen(await px())).toBe(true);
  await page.getByText('Effects and masks',{exact:true}).click();
  const blend=page.getByLabel('Blend mode',{exact:true});
  await blend.selectOption('multiply');await expect.poll(async()=>isBlack(await px())).toBe(true);
  await blend.selectOption('screen');await expect.poll(async()=>isYellow(await px())).toBe(true);
  await blend.selectOption('overlay');await expect.poll(async()=>isRed(await px())).toBe(true);
  await blend.selectOption('lighter');await expect.poll(async()=>isYellow(await px())).toBe(true);
  await blend.selectOption('source-over');
  const mask=page.getByLabel('Mask',{exact:true});
  for(const kind of ['rectangle','ellipse'] as const){
    await mask.selectOption(kind);
    await expect.poll(async()=>isGreen(await px())).toBe(true);
    await expect.poll(async()=>isRed(await px(.02,.02))).toBe(true);
  }
  await mask.selectOption('linear');
  await expect.poll(async()=>isRed(await px(.5,.1))).toBe(true);
  await expect.poll(async()=>isGreen(await px(.5,.9))).toBe(true);
  await mask.selectOption('ellipse');await page.getByLabel('Invert mask').check();
  await expect.poll(async()=>isRed(await px())).toBe(true);
  await mask.selectOption('none');
  await page.getByLabel('Chroma key (green)').check();
  await expect.poll(async()=>isRed(await px())).toBe(true);
  for(let i=0;i<5;i++)await page.getByRole('button',{name:'Shorten timeline by 10 seconds'}).click();
  await page.getByRole('button',{name:'Export MP4'}).click();
  await page.getByRole('button',{name:/^720p/}).click();
  await page.getByRole('group',{name:'Frame rate'}).getByRole('button',{name:'24',exact:true}).click();
  await page.getByRole('button',{name:'Export',exact:true}).click();
  const dl=page.getByTestId('download');await expect(dl).toBeVisible({timeout:100_000});
  const [d]=await Promise.all([page.waitForEvent('download'),dl.click()]);
  const file=(await d.path())!;
  const rgb=execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-ss','1','-i',file,'-frames:v','1','-vf','crop=iw/2:ih/2:iw/4:ih/4,scale=1:1:flags=area','-f','rawvideo','-pix_fmt','rgb24','-']);
  expect(isRed([...rgb])).toBe(true);
});

test('all animated visual controls change the sampled picture and reset',async({page})=>{
  await page.goto('/');await page.evaluate(()=>localStorage.clear());await page.reload();
  await page.getByTestId('import-file').setInputFiles(pattern);
  await expect(page.getByTestId('bin-item')).toHaveCount(1);
  await page.getByRole('button',{name:'Add fx-pattern.mp4 to timeline'}).click();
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
  await page.getByText('Effects and masks',{exact:true}).click();
  for(const name of ['Mosaic','Glitch','RGB split','Film grain','Zoom shake']){
    await set(name,100);await expect.poll(difference).toBeGreaterThan(100);
    await set(name,0);await expect.poll(difference).toBeLessThan(100);
  }
  await page.getByLabel('Mirror',{exact:true}).check();await expect.poll(difference).toBeGreaterThan(100);
  await page.getByLabel('Mirror',{exact:true}).uncheck();await expect.poll(difference).toBeLessThan(100);
});
