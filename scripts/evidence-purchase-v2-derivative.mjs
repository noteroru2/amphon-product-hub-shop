// Node-only verification of a private staged derivative. Do not load Sharp in Workers.
import sharp from 'sharp'
import {createHash} from 'node:crypto'
export async function inspectReviewedDerivative(bytes,expected){
 if(!(bytes instanceof Uint8Array)||bytes.byteLength<12||bytes.byteLength>8*1024*1024||!/^[a-f0-9]{64}$/.test(expected)||createHash('sha256').update(bytes).digest('hex')!==expected)throw Error('DERIVATIVE_HASH_OR_SIZE')
 const meta=await sharp(bytes,{limitInputPixels:25000000,failOn:'error'}).metadata()
 if(meta.format!=='webp'||!meta.width||!meta.height||meta.width>1400||meta.width*meta.height>25000000||meta.exif||meta.xmp||meta.iptc||meta.icc||(meta.pages??1)!==1)throw Error('DERIVATIVE_NOT_STRIPPED')
 // Decode the reviewed file fully to reject truncated/corrupt images.
 await sharp(bytes,{limitInputPixels:25000000,failOn:'error'}).raw().toBuffer()
 return {bytes,format:'webp',metadata_stripped:true,width:meta.width,height:meta.height}
}
