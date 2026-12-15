import test from 'node:test';
import assert from 'node:assert/strict';
import { ColorImageError, normalizeColorImages, productColors } from '../src/utils/colorImages.js';

const variants = [{ color: 'Blue' }, { color: ' blue ' }, { color: 'Dark green' }];

test('uses one photo per real variant color and keeps its canonical name', () => {
  assert.deepEqual(productColors(variants), ['Blue', 'Dark green']);
  assert.deepEqual(normalizeColorImages({ BLUE: 'https://media.example.com/products/photo.png' }, variants), {
    Blue: 'https://media.example.com/products/photo.png',
  });
  assert.deepEqual(normalizeColorImages({}, variants), {});
});

test('rejects unrecognized color names, duplicate mappings and invalid URLs', () => {
  assert.throws(() => normalizeColorImages({ Pink: '/products/pink.png' }, variants), ColorImageError);
  assert.throws(() => normalizeColorImages({ Blue: '/products/blue.png', blue: '/products/duplicate.png' }, variants), ColorImageError);
  assert.throws(() => normalizeColorImages({ Blue: 'data:text/html,example' }, variants), ColorImageError);
});
