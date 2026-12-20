import { expect, test } from '@playwright/test';
import path from 'node:path';
const fx=(name:string)=>path.join(import.meta.dirname,'fixtures',name);

test.beforeEach(async({page})=>{
  await page.goto('/');
  await page.evaluate(()=>localStorage.clear());
  await page.reload();
});

test('separate and link audio, blade synchronized pairs, delete and undo',async({page})=>{
  await page.getByTestId('import-file').setInputFiles(fx('clip.mp4'));
  await page.getByRole('button',{name:'Add clip.mp4 to timeline'}).click();
  const video=page.getByTestId('lane-V1').getByTestId('clip');
  const audio=page.getByTestId('lane-A1').getByTestId('clip');
  await page.getByRole('button',{name:'Separate audio',exact:true}).click();
  await expect(audio).toHaveCount(1);
  await expect(page.getByTestId('lane-V1').getByTestId('clip-audio')).toHaveCount(0);
  await expect(audio).toHaveAttribute('aria-pressed','true');
  await page.getByRole('button',{name:'Unlink',exact:true}).click();
  await expect(audio).toHaveAttribute('aria-pressed','false');
  await audio.click({modifiers:['Shift'],position:{x:20,y:10}});
  await page.getByRole('button',{name:'Link',exact:true}).click();
  const ruler=(await page.getByTestId('ruler').boundingBox())!;
  await page.mouse.click(ruler.x+14,ruler.y+10);
  await page.keyboard.press('Control+b');
  await expect(video).toHaveCount(2);
  await expect(audio).toHaveCount(2);
  await page.keyboard.press('Delete');
  await expect(video).toHaveCount(1);
  await expect(audio).toHaveCount(1);
  await page.getByRole('button',{name:'Undo'}).click();
  await expect(video).toHaveCount(2);
  await expect(audio).toHaveCount(2);
});

test('insert and overwrite drops, multiselect and ripple delete',async({page})=>{
  await page.getByTestId('import-file').setInputFiles(fx('silent.mp4'));
  await page.getByRole('button',{name:'Add silent.mp4 to timeline'}).click();
  const lane=page.getByTestId('lane-V1'), clips=lane.getByTestId('clip');
  const bin=page.getByTestId('bin-item').filter({hasText:'silent.mp4'});
  await page.getByRole('button',{name:'Snap',exact:true}).click();
  await page.getByLabel('Drop mode').selectOption('insert');
  await bin.dragTo(lane,{targetPosition:{x:14,y:30}});
  await expect(clips).toHaveCount(3);
  await expect(lane.getByRole('button',{name:/0:01\.0 to 0:04\.0/})).toBeVisible();
  await page.getByLabel('Drop mode').selectOption('overwrite');
  await bin.dragTo(lane,{targetPosition:{x:0,y:30}});
  await expect(clips).toHaveCount(3);
  const mid=lane.getByRole('button',{name:/0:03\.0 to 0:04\.0/});
  await expect(mid).toBeVisible();
  await mid.click({modifiers:['Shift'],position:{x:5,y:10}});
  await page.getByRole('button',{name:'Ripple delete',exact:true}).click();
  await expect(clips).toHaveCount(1);
  await expect(clips).toHaveAttribute('aria-label',/0:00\.0 to 0:02\.0/);
});
