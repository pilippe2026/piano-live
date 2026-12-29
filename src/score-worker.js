// Prépare la partition dans un fil séparé : écriture des mesures, puis gravure par Verovio.
import createVerovioModule from '../vendor/verovio/verovio-module.mjs';
import { VerovioToolkit } from '../vendor/verovio/verovio.mjs';
import { buildScore } from './score.js';

const ready = createVerovioModule().then((m) => {
  const kit = new VerovioToolkit(m);
  kit.setOptions({ inputFrom: 'musicxml', scale: 100, svgViewBox: true, breaks: 'auto', header: 'auto', footer: 'none',
    pageWidth: 2300, pageHeight: 3253, pageMarginLeft: 140, pageMarginRight: 140, pageMarginTop: 140, pageMarginBottom: 140 }); // A4
  return kit;
});

self.onmessage = async ({ data: { id, notes, options } }) => {
  try {
    const kit = await ready;
    const { xml, meter } = buildScore(notes, options);
    if (!kit.loadData(xml)) throw new Error('partition illisible');
    const pages = Array.from({ length: kit.getPageCount() }, (_, i) => kit.renderToSVG(i + 1));
    postMessage({ id, pages, meter });
  } catch (e) { postMessage({ id, error: String(e?.message || e) }); }
};
