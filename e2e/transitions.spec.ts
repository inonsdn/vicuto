import { expect, test } from '@playwright/test';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vicuto-transitions-'));
const red=path.join(tmp,'transition-red.mp4'), blue=path.join(tmp,'transition-blue.mp4');
test.beforeAll(()=>{
  const ff=(...a:string[])=>execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-y',...a]);
  ff('-f','lavfi','-i','color=c=red:s=320x180:r=30:d=2','-f','lavfi','-i','sine=frequency=440:sample_rate=44100:duration=2','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest',red);
  ff('-f','lavfi','-i','color=c=blue:s=320x180:r=30:d=2','-c:v','libx264','-pix_fmt','yuv420p',blue);
});
test.afterAll(()=>fs.rmSync(tmp,{recursive:true,force:true}));

test('adjacent transition controls, preview pixels, exported overlap and linked sound fade',async({page})=>{
  await page.goto('/');
  await page.evaluate(()=>localStorage.clear());
  await page.reload();
  await page.getByTestId('import-file').setInputFiles([red,blue]);
  await expect(page.getByTestId('bin-item')).toHaveCount(2);
  await page.getByRole('button',{name:'Add transition-red.mp4 to timeline'}).click();
  await page.getByRole('button',{name:'Add transition-blue.mp4 to timeline'}).click();
  const clips=page.getByTestId('lane-V1').getByTestId('clip');
  await expect(clips).toHaveCount(2);
  await clips.first().press('Enter');
  const select=page.getByRole('combobox',{name:'Transition',exact:true});
  await select.selectOption('dissolve');
  const marker=page.getByTestId('transition-marker');
  await expect(marker).toBeVisible();
  await marker.getByRole('button',{name:'Resize transition'}).press('ArrowRight');
  await expect(page.getByRole('spinbutton',{name:'Transition duration'})).toHaveValue('1.1');
  await page.getByRole('spinbutton',{name:'Transition duration'}).fill('1');
  await page.getByRole('spinbutton',{name:'Transition duration'}).press('Enter');
  await expect(page.getByRole('spinbutton',{name:'Transition duration'})).toHaveValue('1');
  await page.getByTestId('ruler').scrollIntoViewIfNeeded();
  const ruler=(await page.getByTestId('ruler').boundingBox())!;
  await page.mouse.click(ruler.x+28,ruler.y+10);
  await expect(page.getByTestId('ruler')).toHaveAttribute('aria-valuenow','2');
  const px=(x=0.5,y=0.5)=>page.getByTestId('preview-canvas').evaluate((c:HTMLCanvasElement,[x,y])=>Array.from(c.getContext('2d')!.getImageData(Math.floor(c.width*x),Math.floor(c.height*y),1,1).data).slice(0,3),[x,y]);
  const isMix=([r,g,b]:number[])=>r>90&&r<170&&b>90&&b<170&&g<35;
  await expect.poll(async()=>isMix(await px())).toBe(true);
  const isRed=([r,g,b]:number[])=>r>180&&g<50&&b<50;
  const isBlue=([r,g,b]:number[])=>b>180&&g<50&&r<50;
  await select.selectOption('dip-black');
  await expect.poll(async()=>(await px()).every(v=>v<30)).toBe(true);
  await select.selectOption('dip-white');
  await expect.poll(async()=>(await px()).every(v=>v>220)).toBe(true);
  for (const [kind,x1,y1,x2,y2] of [
    ['wipe-left',0.25,0.5,0.75,0.5], ['wipe-right',0.75,0.5,0.25,0.5],
    ['wipe-up',0.5,0.25,0.5,0.75], ['wipe-down',0.5,0.75,0.5,0.25],
    ['slide',0.25,0.5,0.75,0.5],
  ] as const) {
    await select.selectOption(kind);
    await expect.poll(async()=>isRed(await px(x1,y1))&&isBlue(await px(x2,y2))).toBe(true);
  }
  await select.selectOption('zoom');
  await expect.poll(async()=>isMix(await px())).toBe(true);
  await select.selectOption('dissolve');
  await expect.poll(async()=>isMix(await px())).toBe(true);
  const preview=await px();
  for(let i=0;i<5;i++) await page.getByRole('button',{name:'Shorten timeline by 10 seconds'}).click();
  await page.getByRole('button',{name:'Export MP4'}).click();
  await page.getByRole('button',{name:/^720p/}).click();
  await page.getByRole('group',{name:'Frame rate'}).getByRole('button',{name:'24',exact:true}).click();
  await page.getByRole('button',{name:'Export',exact:true}).click();
  const dl=page.getByTestId('download');
  await expect(dl).toBeVisible({timeout:100_000});
  const [download]=await Promise.all([page.waitForEvent('download'),dl.click()]);
  const file=(await download.path())!;
  const rgb=execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-ss','2','-i',file,'-frames:v','1','-vf','crop=iw/2:ih/2:iw/4:ih/4,scale=1:1:flags=area','-f','rawvideo','-pix_fmt','rgb24','-']);
  expect(isMix(Array.from(rgb))).toBe(true);
  for(let i=0;i<3;i++) expect(Math.abs(rgb[i]-preview[i])).toBeLessThan(30);
  const vol=(a:number,d:number)=>{
    const r=spawnSync('ffmpeg',['-hide_banner','-ss',String(a),'-t',String(d),'-i',file,'-vn','-af','volumedetect','-f','null','-']);
    const m=r.stderr.toString().match(/mean_volume:\s*(-?[\d.]+|-inf) dB/);
    if (!m) throw new Error(r.stderr.toString());
    return Number(m[1]);
  };
  expect(vol(2.1,0.15)).toBeLessThan(vol(0.5,0.15)-5);
  expect(vol(2.8,0.15)).toBeLessThan(-70);
});
