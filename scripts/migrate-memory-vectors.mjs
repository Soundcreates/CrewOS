import { migrateLegacyMemoryVectors } from '../build/memory.js';

try {
  const { migrated } = await migrateLegacyMemoryVectors();
  console.log(`Migrated ${migrated} memory vector(s) to Pinecone.`);
} catch (error) {
  console.error(error.message || 'Memory vector migration failed.');
  process.exitCode = 1;
}
