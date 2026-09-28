// One-time, deliberate download of the garment-identity models (~52 MB total).
// The API itself never downloads models (see src/lib/garmentsim.mjs).
process.env.ALLOW_MODEL_DOWNLOAD = 'true';
const { MODELS } = await import('../src/lib/garmentsim.mjs');
const { pipeline, env } = await import('@huggingface/transformers');
env.allowRemoteModels = true;
console.log(`Downloading ${MODELS.length} models into ${env.cacheDir}:`);
for (const [task, id, size] of MODELS) {
  process.stdout.write(`  ${id} (${size}) … `);
  await pipeline(task, id, { dtype: 'q8' });
  console.log('ok');
}
