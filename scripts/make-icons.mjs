// One-off: rasterise public/icon.svg into the PNG sizes the web manifest needs.
import sharp from 'sharp';
const src = 'public/icon.svg';
await sharp(src).resize(192, 192).png().toFile('public/icon-192.png');
await sharp(src).resize(512, 512).png().toFile('public/icon-512.png');
await sharp(src).resize(360, 360).extend({ top: 76, bottom: 76, left: 76, right: 76, background: '#14110f' }).png().toFile('public/icon-512-maskable.png');
console.log('icons written');
