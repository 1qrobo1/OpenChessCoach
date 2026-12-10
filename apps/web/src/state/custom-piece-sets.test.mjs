import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REQUIRED_PIECE_IDS,
  buildSpriteFromPieceFiles,
  deleteCustomPieceSet,
  getCustomPieceSetById,
  parsePieceIdFromFilename,
  readCustomPieceSets,
  sanitizeSvgMarkup,
  saveCustomPieceSet,
  validateSpriteSvg
} from './custom-piece-sets.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); }
  };
}

function createSampleSprite(ids = REQUIRED_PIECE_IDS, { uppercase = false, extra = '' } = {}) {
  const groups = ids.map((id) => {
    const actualId = uppercase ? `${id[0]}${id[1].toUpperCase()}` : id;
    return `<g id="${actualId}"><circle cx="20" cy="20" r="14" fill="${id[0] === 'w' ? '#fff' : '#222'}"/></g>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40">${extra}${groups}</svg>`;
}

test('parsePieceIdFromFilename matches standard codes and full words', () => {
  assert.equal(parsePieceIdFromFilename('wK.svg'), 'wk');
  assert.equal(parsePieceIdFromFilename('bp.png'), 'bp');
  assert.equal(parsePieceIdFromFilename('folder/my-set_bQ.webp'), 'bq');
  assert.equal(parsePieceIdFromFilename('white_knight.svg'), 'wn');
  assert.equal(parsePieceIdFromFilename('black-rook.png'), 'br');
  assert.equal(parsePieceIdFromFilename('WhiteBishop.svg'), 'wb');
  assert.equal(parsePieceIdFromFilename('queen_white.png'), 'wq');
  assert.equal(parsePieceIdFromFilename('random-background.png'), null);
});

test('sanitizeSvgMarkup strips script tags, foreignObject, inline handlers, and unsafe URLs', () => {
  const dirty = createSampleSprite(REQUIRED_PIECE_IDS, {
    extra: '<script>alert(1)</script><foreignObject><div>x</div></foreignObject><g onclick="evil()" onload="bad()"><image href="javascript:alert(2)" /><a xlink:href="https://evil.example/x"></a></g>'
  });
  const clean = sanitizeSvgMarkup(dirty);
  assert.equal(clean.includes('<script'), false);
  assert.equal(clean.includes('foreignObject'), false);
  assert.equal(clean.includes('onclick'), false);
  assert.equal(clean.includes('onload'), false);
  assert.equal(clean.includes('javascript:'), false);
  assert.equal(clean.includes('evil.example'), false);
  assert.equal(clean.includes('<?xml'), false);
  assert.equal(clean.startsWith('<svg'), true);
});

test('validateSpriteSvg normalizes camelCase IDs and rejects missing pieces', () => {
  const camelValid = validateSpriteSvg(createSampleSprite(REQUIRED_PIECE_IDS, { uppercase: true }));
  assert.equal(camelValid.ok, true);
  assert.equal(camelValid.pieceCount, 12);
  assert.equal(camelValid.spriteSvg.includes('id="wk"'), true);
  assert.equal(camelValid.spriteSvg.includes('id="bq"'), true);

  const partial = validateSpriteSvg(createSampleSprite(REQUIRED_PIECE_IDS.slice(0, 10)));
  assert.equal(partial.ok, false);
  assert.deepEqual(partial.missingIds, ['bn', 'bp']);
});

test('buildSpriteFromPieceFiles compiles 12 mixed SVG and PNG files into a sanitized sprite', () => {
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
  const entries = REQUIRED_PIECE_IDS.map((id, index) => {
    const fileName = `${id[0]}${id[1].toUpperCase()}.${index % 2 === 0 ? 'svg' : 'png'}`;
    if (index % 2 === 0) {
      return {
        name: fileName,
        svgText: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><script>bad()</script><rect width="40" height="40"/></svg>`
      };
    }
    return { name: fileName, dataUrl: tinyPng };
  });

  const built = buildSpriteFromPieceFiles(entries);
  assert.equal(built.ok, true);
  assert.equal(built.pieceCount, 12);
  assert.equal(built.spriteSvg.includes('<g id="wk">'), true);
  assert.equal(built.spriteSvg.includes('<g id="bp">'), true);
  // Decoded SVG base64 should not contain stripped script tags
  const match = built.spriteSvg.match(/data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/);
  assert.ok(match);
  const decodedSvg = Buffer.from(match[1], 'base64').toString('utf8');
  assert.equal(decodedSvg.includes('<script'), false);
});

test('buildSpriteFromPieceFiles reports missing pieces cleanly', () => {
  const result = buildSpriteFromPieceFiles([
    { name: 'wK.png', dataUrl: 'data:image/png;base64,AAAA' },
    { name: 'bK.png', dataUrl: 'data:image/png;base64,AAAA' }
  ]);
  assert.equal(result.ok, false);
  assert.equal(result.missingIds.length, 10);
  assert.deepEqual(result.matchedIds, ['wk', 'bk']);
});

test('saveCustomPieceSet, readCustomPieceSets, getCustomPieceSetById, and deleteCustomPieceSet persist cleanly', () => {
  const storage = createMemoryStorage();
  const sprite = createSampleSprite();

  const saved = saveCustomPieceSet({ name: 'Wood Carved', spriteSvg: sprite, source: 'sprite' }, storage);
  assert.equal(saved.ok, true);
  assert.equal(saved.set.id, 'custom:wood-carved');
  assert.equal(saved.set.label, 'Wood Carved');

  const duplicate = saveCustomPieceSet({ name: 'Wood Carved', spriteSvg: sprite, source: 'sprite' }, storage);
  assert.equal(duplicate.ok, true);
  assert.equal(duplicate.set.id, 'custom:wood-carved-2');

  assert.equal(readCustomPieceSets(storage).length, 2);
  assert.equal(getCustomPieceSetById('custom:wood-carved', storage)?.label, 'Wood Carved');

  const remaining = deleteCustomPieceSet('custom:wood-carved', storage);
  assert.equal(remaining.length, 1);
  assert.equal(getCustomPieceSetById('custom:wood-carved', storage), null);
});
