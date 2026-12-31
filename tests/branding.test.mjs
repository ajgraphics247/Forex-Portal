import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {optimize} from '../lib/brand-image.mjs';
test('Convert images to bounded PNGs and reject unsafe or oversized uploads',async()=>{
 const source=await sharp({create:{width:1200,height:280,channels:3,background:'green'}}).webp().toBuffer();
 const blob=new Blob([source]);
 for(const icon of [false,true]){
  const png=await optimize(blob,icon);
  const meta=await sharp(Buffer.from(png,'base64')).metadata();
  assert.equal(meta.format,'png');
  assert.equal(meta.width,icon?64:720);
  if(icon)assert.equal(meta.height,64);
 }
 await assert.rejects(()=>optimize(new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"></svg>']),true));
 await assert.rejects(()=>optimize(new Blob(['broken']),false));
 await assert.rejects(()=>optimize(new Blob([new Uint8Array(1048577)]),true));
});
