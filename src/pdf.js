// Pages de partition (images SVG au format A4) -> fichier PDF, sans bibliothèque.
const W = 2480, H = 3508;        // A4 à 300 points par pouce

async function grayPixels(img) {
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
  ctx.drawImage(img, 0, 0, W, H);
  const rgba = ctx.getImageData(0, 0, W, H).data, gray = new Uint8Array(W * H);
  for (let i = 0; i < gray.length; i++) gray[i] = rgba[i * 4 + 1];
  canvas.width = canvas.height = 0; // rend la mémoire tout de suite (Safari)
  const packed = new Blob([gray]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(packed).arrayBuffer());
}

export async function makePdf(images, title) {
  const parts = [], offsets = [];
  let size = 0;
  const put = (x) => { const b = typeof x === 'string' ? new TextEncoder().encode(x) : x; parts.push(b); size += b.length; };
  const object = (n, ...body) => { offsets[n] = size; put(`${n} 0 obj\n`); body.forEach(put); put('\nendobj\n'); };
  const hex = [0xfeff, ...title.split('').map((c) => c.charCodeAt(0))];
  put('%PDF-1.4\n');
  object(1, '<</Type/Catalog/Pages 2 0 R>>');
  object(2, `<</Type/Pages/Count ${images.length}/Kids[${images.map((_, i) => `${4 + i * 3} 0 R`).join(' ')}]>>`);
  object(3, `<</Title<${hex.map((c) => c.toString(16).padStart(4, '0')).join('')}>/Producer(Piano Live)>>`);
  for (let i = 0; i < images.length; i++) {
    const page = 4 + i * 3, draw = 'q 595.28 0 0 841.89 0 0 cm /I Do Q';
    object(page, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 595.28 841.89]/Resources<</XObject<</I ${page + 2} 0 R>>>>/Contents ${page + 1} 0 R>>`);
    object(page + 1, `<</Length ${draw.length}>>stream\n${draw}\nendstream`);
    const data = await grayPixels(images[i]);
    object(page + 2, `<</Type/XObject/Subtype/Image/Width ${W}/Height ${H}/ColorSpace/DeviceGray/BitsPerComponent 8/Filter/FlateDecode/Length ${data.length}>>stream\n`, data, '\nendstream');
  }
  const xref = size;
  put(`xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`);
  put(`trailer\n<</Size ${offsets.length}/Root 1 0 R/Info 3 0 R>>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
