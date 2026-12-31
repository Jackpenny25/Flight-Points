import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {findRegister} from '../src/utils/registerFrame.ts';

export const sha = value=>createHash('sha256').update(value).digest('hex');
export async function decode(fileName, expectedHash, preview=false, previousGrid=null) {
  const bytes=fs.readFileSync(fileName);
  if(sha(bytes)!==expectedHash)throw Error('Source changed. Review the photo manifest.');
  let input=bytes;
  if(/\.heic$/i.test(fileName)){
    // Windows Imaging Component decodes to memory without saving an extra copy.
    const ps = [
      "$ErrorActionPreference='Stop'",
      'Add-Type -AssemblyName PresentationCore',
      '$img=[Windows.Media.Imaging.BitmapImage]::new()',
      '$img.BeginInit()','$img.UriSource=[Uri]::new($env:FP_PHOTO)',
      '$img.DecodePixelWidth=1100','$img.CacheOption="OnLoad"','$img.EndInit()',
      '$enc=[Windows.Media.Imaging.JpegBitmapEncoder]::new()',
      '$enc.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($img))',
      '$stream=[IO.MemoryStream]::new()','$enc.Save($stream)','$stream.WriteTo([Console]::OpenStandardOutput())'
    ].join(';');
    input=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',ps],
      {env:{...process.env,FP_PHOTO:fileName},windowsHide:true,maxBuffer:16000000});
  }
  const {data,info}=await sharp(input).rotate().resize(2040,2040,{fit:'inside',withoutEnlargement:true})
    .ensureAlpha().raw().toBuffer({resolveWithObject:true});
  let grid=null, original=null, sections, carried=0;
  for(const angle of (info.width>info.height?[90,270]:[0,180])){
    const frame=await sharp(data,{raw:info}).rotate(angle).raw().toBuffer({resolveWithObject:true});
    const result=findRegister({...frame.info,data:frame.data});
    if(result?.grid){
      grid=result.grid;
      sections=result.sections;
      if(preview&&previousGrid&&sha(grid)!==previousGrid){
        const legacy=findRegister({...frame.info,data:frame.data},true);
        const count=sections?.[0]?.count??grid.length/(320*24*4);
        if(legacy?.grid?.length===count*320*24*4&&sha(legacy.grid)===previousGrid)carried=count;
      }
      if(preview) original=await sharp(frame.data,{raw:frame.info}).resize({width:980,withoutEnlargement:true}).jpeg().toBuffer();
      break;
    }
  }
  return {grid,original,sections,carried};
}
