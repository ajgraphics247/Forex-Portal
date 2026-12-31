import sharp from 'sharp';
export async function optimize(file,icon){
 if(!file||typeof file==='string'||file.size<1||file.size>(icon?1048576:2097152))throw Error('size');
 const input=sharp(Buffer.from(await file.arrayBuffer()),{limitInputPixels:16000000,failOn:'error'});
 const meta=await input.metadata();
 if(!['png','jpeg','webp'].includes(meta.format)||(meta.pages||1)>1)throw Error('format');
 const out=await input.rotate().resize(icon?
  {width:64,height:64,fit:'contain',background:'#00000000'}:
  {width:720,height:240,fit:'inside',withoutEnlargement:true}
 ).png({palette:true,compressionLevel:9}).toBuffer();
 return out.toString('base64');
}
