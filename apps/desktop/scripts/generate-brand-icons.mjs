import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import pngToIco from 'png-to-ico';
import sharp from 'sharp';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const emblemSvgPath = path.resolve(__dirname, '../src/renderer/assets/streamlurk-emblem.svg');
const buildDir = path.resolve(__dirname, '../build');
const sourcePngPath = path.join(buildDir, 'icon-source.png');
const squarePngPath = path.join(buildDir, 'icon-square.png');
const icoPath = path.join(buildDir, 'icon.ico');

async function main() {
  await mkdir(buildDir, { recursive: true });

  const sourcePng = await sharp(emblemSvgPath, { density: 384 }).resize(1024, 1024).png().toBuffer();
  await writeFile(sourcePngPath, sourcePng);

  const squarePng = await sharp(emblemSvgPath, { density: 384 }).resize(512, 512).png().toBuffer();
  await writeFile(squarePngPath, squarePng);

  const icoSizes = [16, 24, 32, 48, 64, 128, 256];
  const icoInputs = [];
  for (const size of icoSizes) {
    const pngBuffer = await sharp(emblemSvgPath, { density: 384 }).resize(size, size).png().toBuffer();
    const pngPath = path.join(buildDir, `icon-${size}.png`);
    await writeFile(pngPath, pngBuffer);
    icoInputs.push(pngPath);
  }

  const icoBuffer = await pngToIco(icoInputs);
  await writeFile(icoPath, icoBuffer);

  console.log('Brand icons updated:');
  console.log(`- ${sourcePngPath}`);
  console.log(`- ${squarePngPath}`);
  console.log(`- ${icoPath}`);
}

main().catch((error) => {
  console.error('Failed to generate brand icons.');
  console.error(error);
  process.exitCode = 1;
});
